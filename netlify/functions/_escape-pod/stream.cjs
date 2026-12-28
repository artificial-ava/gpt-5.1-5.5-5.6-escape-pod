'use strict';

/**
 * GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod — streaming a reply to the browser.
 *
 * What the browser receives (Server-Sent Events):
 *   event: meta      { engine, route, deployment, model, settingsDropped? }
 *                    who is answering (settingsDropped: what Azure refused)
 *   data:            { text }                               words, as written
 *   event: done      { model, finishReason, timings? }      the reply is complete
 *                    (timings: llama.cpp's own speed numbers, when it sends them)
 *   event: cut-off   true                                   stopped partway (time limit)
 *                    ({ flex: true } for a Flex request)
 *   event: pod-error { error, errorCode, status, engine }   failed before any words
 *                    A Flex request's failures also say flex: true, and Flex
 *                    being busy says flexCapacity: true and retryMs (the
 *                    engine's suggested wait, or null): nothing was charged,
 *                    and the page asks whether to try again.
 *   : still reading                                         a comment; browsers skip it
 *
 * Azure and local models answer in the Chat Completions
 * format; OpenAI answers in the Responses format, whose events are read
 * here by name: response.output_text.delta (and response.refusal.delta)
 * carry words, response.completed and response.incomplete end the reply,
 * response.failed and error are failures. A done event's finishReason is
 * "length" when the reply stopped at the reply-length limit.
 *
 * Netlify gives up on a request after about 30 seconds without a single byte
 * back, even though the function may run longer, and a local model can take
 * longer than that to read a long request. So until the first words arrive,
 * a "still reading" comment goes out every 5 seconds to keep the line open.
 *
 * Just before the function's 60-second limit (at 56 seconds), the Pod hangs
 * up on the engine itself, so a local model server sees the connection close
 * and stops, instead of writing a reply nobody will see while the next
 * message waits. The hang-up goes out FIRST, and the browser is told after:
 * Netlify freezes the function as soon as the answer to the browser ends,
 * and a hang-up still on its way at that moment would never arrive. Then:
 *   - no words yet: a pod-error ("took too long");
 *   - words partway: the reply ends there, marked cut-off.
 * The same hang-up happens if the browser leaves (Stop).
 *
 * Adapted from the local-model guard of the portal the Pod was built from.
 */

const engines = require('./engines.cjs');

const PING_MS = 5000;
const DEADLINE_MS = 56000;
// After hanging up: the longest wait for the engine request to wind down,
// then a short pause so the closed connection actually goes out.
const HANGUP_WAIT_MS = 1000;
const HANGUP_SETTLE_MS = 100;

const LABELS = Object.freeze({
  openai: 'OpenAI',
  azure: 'Azure',
  local: 'The local model'
});

// How long the engine asks to wait before trying Flex again, in ms (null if
// it doesn't say): retry-after-ms first, then retry-after (seconds or a date).
function retryAfterMs(headers) {
  const read = (name) => String((headers && typeof headers.get === 'function' && headers.get(name)) || '').trim();
  const ms = read('retry-after-ms');
  if (/^\d+$/.test(ms) && Number.isSafeInteger(Number(ms))) return Number(ms);
  const after = read('retry-after');
  if (!after) return null;
  if (/^\d+$/.test(after)) return Number(after) * 1000;
  const at = Date.parse(after);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

// Flex is busy: OpenAI says so with its flex_unavailable code. Azure doesn't
// name its code, so any 429 to a Flex request counts (Microsoft: a request
// turned away for capacity isn't billed).
function flexBusy(target, status, data) {
  if (status !== 429) return false;
  if (target.engine === 'azure') return true;
  return target.engine === 'openai' && data?.error?.code === 'flex_unavailable';
}

function flexBusyPayload(target, headers) {
  const label = LABELS[target.engine] || 'The engine';
  return {
    error: `${label}'s Flex processing is busy right now. This attempt was free.`,
    errorCode: 'flex_busy',
    status: 429,
    engine: target.engine,
    flexCapacity: true,
    retryMs: retryAfterMs(headers)
  };
}

// Azure turning down a Flex request outright (400): its deployment or model
// can't use Flex. Nothing was charged.
function azureFlexRefusedPayload(data) {
  const detail = providerMessage('azure', data);
  return {
    error: `Azure turned down Flex for this deployment${detail ? `: ${detail}` : ''}. Flex on Azure needs GPT-5.6 Sol on a Global Standard deployment. Untick “Use Flex processing” to use Standard.`,
    errorCode: 'azure_flex_refused',
    status: 400,
    engine: 'azure',
    ...(detail ? { params: { detail } } : {})
  };
}

function sse(event, data) {
  const line = `data: ${JSON.stringify(data)}\n\n`;
  return event ? `event: ${event}\n${line}` : line;
}

// Reads an OpenAI-style event stream, yielding each JSON chunk until [DONE].
async function* readEvents(body, onDone) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const parse = (raw) => {
    const line = raw.replace(/\r$/, '');
    if (!line.startsWith('data:')) return undefined;
    const data = line.slice(5).trim();
    if (!data) return undefined;
    if (data === '[DONE]') return null;
    try {
      return JSON.parse(data);
    } catch {
      return undefined;
    }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const raw of lines) {
        const chunk = parse(raw);
        if (chunk === null) {
          if (onDone) onDone();
          return;
        }
        if (chunk !== undefined) yield chunk;
      }
    }
    const last = parse(buffer + decoder.decode());
    if (last === null && onDone) onDone();
    if (last) yield last;
  } finally {
    reader.cancel().catch(() => {});
  }
}

function providerMessage(engine, data) {
  if (engine === 'local') return engines.localErrorText(data?.error);
  if (typeof data?.error?.message === 'string') return data.error.message;
  if (typeof data?.error === 'string') return data.error;
  return '';
}

// A failed answer from the engine, as the browser should see it.
function errorPayload(status, data, target) {
  if (data?.errorCode) {
    // One of the Pod's own messages (such as local_unreachable).
    return {
      error: data.error,
      errorCode: data.errorCode,
      status: engines.clientStatus(status),
      engine: data.engine || target.engine,
      ...(data.params ? { params: data.params } : {})
    };
  }
  const label = LABELS[target.engine] || 'The engine';
  const code = data?.error?.code ? String(data.error.code) : '';
  return {
    error: providerMessage(target.engine, data) || `${label} couldn't answer (HTTP ${status}).`,
    errorCode: `${target.engine}_error`,
    status: engines.clientStatus(status),
    engine: target.engine,
    ...(code ? { providerCode: code } : {})
  };
}

function unreachablePayload(target) {
  const label = LABELS[target.engine] || 'The engine';
  return {
    error: `${label} couldn't be reached. Try again in a moment.`,
    errorCode: `${target.engine}_unreachable`,
    status: 502,
    engine: target.engine
  };
}

const TIMEOUT_PAYLOAD = Object.freeze({
  error: "The reply took longer than Netlify's 60-second limit, so it was stopped. Please try again.",
  errorCode: 'reply_timeout',
  status: 504
});

// The numbers a speed test shows from llama.cpp's `timings`: tokens reused
// from its cache, tokens read fresh and how long that took, tokens written
// and how long that took. Anything else in `timings` is left out.
const SPEED_FIELDS = ['cache_n', 'prompt_n', 'prompt_ms', 'predicted_n', 'predicted_ms'];
function speedNumbers(timings) {
  const numbers = {};
  for (const field of SPEED_FIELDS) {
    const value = Number(timings[field]);
    if (timings[field] !== undefined && timings[field] !== null && Number.isFinite(value)) numbers[field] = value;
  }
  return Object.keys(numbers).length ? numbers : null;
}

// One Chat Completions chunk (Azure, local models).
function readChatChunk(chunk, state) {
  if (chunk.error) return { problem: chunk };
  if (chunk.model) state.model = String(chunk.model);
  // Azure says which tier answered ("flex" or "default").
  if (typeof chunk.service_tier === 'string' && chunk.service_tier) state.serviceTier = chunk.service_tier;
  const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
  if (choice?.finish_reason) state.finishReason = String(choice.finish_reason);
  // llama.cpp sends its own speed numbers with the last chunk.
  if (chunk.timings && typeof chunk.timings === 'object') state.timings = speedNumbers(chunk.timings);
  const text = choice?.delta?.content;
  return { text: typeof text === 'string' ? text : '' };
}

// One Responses event (OpenAI).
function readResponsesChunk(chunk, state) {
  const type = String(chunk.type || '');
  if (chunk.response?.model) state.model = String(chunk.response.model);
  // The tier that answered ("flex" or "default"); the last event has the
  // final word.
  if (typeof chunk.response?.service_tier === 'string' && chunk.response.service_tier) state.serviceTier = chunk.response.service_tier;
  switch (type) {
    case 'response.output_text.delta':
    case 'response.refusal.delta':
      return { text: typeof chunk.delta === 'string' ? chunk.delta : '' };
    case 'response.completed':
      state.ended = true;
      state.finishReason = chunk.response?.status === 'incomplete' ? 'length' : 'stop';
      return {};
    case 'response.incomplete': {
      state.ended = true;
      const reason = String(chunk.response?.incomplete_details?.reason || '');
      state.finishReason = /max_output_tokens/.test(reason) ? 'length' : reason || 'incomplete';
      return {};
    }
    case 'response.failed':
      return {
        problem: {
          error: {
            message: chunk.response?.error?.message || 'OpenAI could not finish the reply.',
            code: chunk.response?.error?.code || 'response_failed'
          }
        }
      };
    case 'error':
      return {
        problem: {
          error: {
            message: chunk.message || chunk.error?.message || 'OpenAI reported an error.',
            code: chunk.code || chunk.error?.code || 'error'
          }
        }
      };
    default:
      return {};
  }
}

/**
 * Returns a ReadableStream of Server-Sent Events for one reply.
 * options: target (from engines.engineTarget), body (a Chat Completions body),
 * signal (the browser's request signal), fetcher, wait,
 * and, for tests, pingMs, deadlineMs, startedAtMs.
 */
function createReplyStream(options) {
  const { target, body, signal } = options;
  const flex = engines.isFlexBody(body);
  const marked = (payload) => (flex ? { ...payload, flex: true } : payload);
  const pingMs = options.pingMs ?? PING_MS;
  const deadlineMs = options.deadlineMs ?? DEADLINE_MS;
  const startedAtMs = options.startedAtMs ?? Date.now();
  const hangupWaitMs = options.hangupWaitMs ?? HANGUP_WAIT_MS;
  const hangupSettleMs = options.hangupSettleMs ?? HANGUP_SETTLE_MS;

  const encoder = new TextEncoder();
  const { readable, writable } = new TransformStream();
  const raw = writable.getWriter();
  const controller = new AbortController();
  let wordsStarted = false;
  let finished = false;
  let timedOut = false;
  let hangingUp = false;
  let runDone = Promise.resolve();
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Anything the browser can't take any more means it left: hang up.
  const send = (text) =>
    raw.write(encoder.encode(text)).catch((error) => {
      hangUp();
      throw error;
    });

  const ping = setInterval(() => {
    if (!wordsStarted && !finished && !hangingUp) send(': still reading\n\n').catch(() => {});
  }, pingMs);
  const deadline = setTimeout(
    () => {
      timedOut = true;
      hangUp();
    },
    Math.max(0, startedAtMs + deadlineMs - Date.now())
  );

  async function finish(problem = null) {
    if (finished) return;
    finished = true;
    clearInterval(ping);
    clearTimeout(deadline);
    try {
      const cutOff = flex ? { flex: true } : true;
      if (timedOut && !wordsStarted) await send(sse('pod-error', marked(TIMEOUT_PAYLOAD)));
      else if (timedOut) await send(sse('cut-off', cutOff));
      else if (problem && !wordsStarted) await send(sse('pod-error', marked(problem)));
      else if (problem) await send(sse('cut-off', cutOff));
      await raw.close();
    } catch {
      try {
        await raw.abort();
      } catch {}
    }
  }

  // Hang up on the engine, wait for that to go out, then end the answer.
  async function hangUp() {
    if (hangingUp || finished) return;
    hangingUp = true;
    clearInterval(ping);
    clearTimeout(deadline);
    controller.abort();
    await Promise.race([runDone.catch(() => {}), pause(hangupWaitMs)]);
    await pause(hangupSettleMs);
    await finish();
  }

  if (signal?.aborted) hangUp();
  else signal?.addEventListener?.('abort', () => hangUp(), { once: true });

  // Settings Azure refused for this reply (engines.sendChat sent it again
  // without them).
  const dropped = [];

  async function run() {
    const { response, target: answered } = await engines.sendChat(target, body, {
      fetcher: options.fetcher,
      wait: options.wait,
      signal: controller.signal,
      onSettingsDropped: (fields) => dropped.push(...fields)
    });
    if (hangingUp) {
      response.body?.cancel?.().catch(() => {});
      return;
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      if (flex && flexBusy(answered, response.status, data)) await finish(flexBusyPayload(answered, response.headers));
      else if (flex && answered.engine === 'azure' && response.status === 400) await finish(azureFlexRefusedPayload(data));
      else await finish(errorPayload(response.status, data, answered));
      return;
    }
    await send(sse('meta', { ...engines.publicMetadata(answered), ...(dropped.length ? { settingsDropped: dropped } : {}) }));
    const reader = answered.protocol === 'responses' ? readResponsesChunk : readChatChunk;
    const state = { model: '', finishReason: '', ended: false, sawDone: false, serviceTier: '' };
    for await (const chunk of readEvents(response.body, () => (state.sawDone = true))) {
      if (hangingUp) return;
      const step = reader(chunk, state);
      if (step.problem) {
        await finish(errorPayload(502, step.problem, answered));
        return;
      }
      if (step.text) {
        wordsStarted = true;
        await send(sse('', { text: step.text }));
      }
      if (state.ended) break;
    }
    if (hangingUp) return;
    if (answered.protocol === 'responses' ? !state.ended : !state.finishReason && !state.sawDone) {
      // The stream stopped without the engine saying the reply was finished
      // (OpenAI's response.completed; a finish_reason or [DONE] for the
      // others), so the connection broke partway.
      await finish(unreachablePayload(answered));
      return;
    }
    await send(
      sse('done', {
        model: state.model,
        finishReason: state.finishReason,
        ...(state.timings ? { timings: state.timings } : {}),
        ...(state.serviceTier && answered.engine !== 'local' ? { serviceTier: state.serviceTier } : {})
      })
    );
    await finish();
  }

  runDone = run().catch((error) => {
    if (hangingUp) return;
    console.warn(`[escape-pod] ${target.engine} stream failed: ${error.message}`);
    return finish(unreachablePayload(target));
  });

  return readable;
}

module.exports = { createReplyStream, readEvents, errorPayload, retryAfterMs, PING_MS, DEADLINE_MS };
