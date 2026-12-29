'use strict';

/**
 * GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod — engine router.
 *
 * Decides where a companion's message goes and builds the request for it.
 *
 * Engines:
 *   - "openai":   OpenAI's Responses API. Replies shown all at once keep the
 *                 portal's own openai-proxy; streamed replies come through the
 *                 Pod, with the request built by the portal's own
 *                 openai-model-config.js (buildResponseRequest), so the model,
 *                 reasoning and verbosity settings are exactly the portal's.
 *   - "azure":    an Azure OpenAI deployment (Chat Completions, through
 *                 Azure's /openai/v1/ address), with an optional backup
 *                 deployment of the SAME model in another region, used only
 *                 when the main one is busy or failing. It gets the same
 *                 reasoning effort and verbosity the portal would send OpenAI.
 *   - "local":    an OpenAI-compatible model server on your own computer
 *                 (for example llama.cpp behind a tunnel). One try, no backup.
 *
 * Flex processing (half price, slower, sometimes busy) is chosen per message
 * by the page: `useFlex` is Ellivien's own "Use Flex processing" (GPT-5.6
 * Sol). It applies to whichever engine answers: OpenAI, or Azure when the
 * portal allows Flex there (a GPT-5.6 Sol deployment on Global Standard, with
 * AZURE_OPENAI_FLEX=on). The local model ignores it. (`azureFlex`, sent by
 * Pod 1.1.0 test builds, is still read as the same choice for Azure.) A Flex
 * request gets one try, never a quiet retry or
 * backup, and is never sent at full price instead: if Flex can't be used, the
 * message is refused with a clear reason.
 *
 * Rules:
 *   - Never switches engine or model on its own. A missing setting or a
 *     failing engine is a clear error, never a quiet answer from elsewhere.
 *   - Keys are read only on the server and never appear in errors, status
 *     or metadata.
 *   - A provider rejecting the Pod's own key (401/403) is passed on as 502,
 *     so the portal never mistakes it for the person's sign-in expiring.
 *
 * Every function takes `env` (defaults to process.env), so tests can pass
 * their own settings.
 */

const { shapeForLocal, wellFormedText } = require('./local-shaping.cjs');

const ENGINE_IDS = Object.freeze(['openai', 'azure', 'local']);

const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const DEFAULT_MAX_OUTPUT_TOKENS = 4000;
const AZURE_TIMEOUT_MS = 30000;
// A local model can take a while to read a long prompt before its first word.
const LOCAL_TIMEOUT_MS = 60000;
const RETRY_DELAY_MS = 800;
// A Flex reply can take longer to start. Its request waits past the stream's
// own 56-second deadline (stream.cjs), so that deadline's plain "took too
// long" message is the one shown, not "couldn't be reached".
const FLEX_TIMEOUT_MS = 58000;
// "Busy or temporarily broken": worth one more try, then the backup.
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

// Request fields Azure's Chat Completions API does not accept. (`model` is
// set to the deployment's name.)
const AZURE_UNSUPPORTED_FIELDS = Object.freeze(['prompt_cache_key', 'prompt_cache_retention', 'store']);
// Settings Azure may refuse for a given model. If it does, the request is
// sent once more without that one, and the model uses its own default.
const AZURE_OPTIONAL_FIELDS = Object.freeze(['reasoning_effort', 'verbosity']);
// Request fields a local OpenAI-compatible server may not understand.
const LOCAL_UNSUPPORTED_FIELDS = Object.freeze(['prompt_cache_key', 'prompt_cache_retention', 'store']);

// `params` carries the details in a message (such as which settings are
// missing), so the page can show it in the portal's chosen language.
class EngineError extends Error {
  constructor(code, message, statusCode = 500, engine = '', params = null) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.statusCode = statusCode;
    this.engine = engine;
    this.params = params;
  }
}

// ── Settings ───────────────────────────────────────────────────────────────

function setting(env, name) {
  return String(env[name] || '').trim();
}

function normalizeEngine(value) {
  const engine = String(value || '').trim().toLowerCase();
  return ENGINE_IDS.includes(engine) ? engine : '';
}

// The engine chosen in Netlify settings. Unset or unknown means OpenAI, the
// portal's original engine.
function configuredEngine(env = process.env) {
  return normalizeEngine(setting(env, 'ESCAPE_POD_ENGINE')) || 'openai';
}

// Keeps only the start of an Azure address (https://<name>.openai.azure.com),
// so one copied with /openai/v1, a deployment path or a slash on the end
// still works.
function normalizeAzureEndpoint(value) {
  const text = String(value || '').trim();
  try {
    const url = new URL(text);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin;
  } catch {}
  return text.replace(/\/+$/, '').replace(/\/openai(\/v1)?$/i, '');
}

function azureConfig(env = process.env, prefix = 'AZURE_OPENAI', defaults = {}) {
  const endpoint = normalizeAzureEndpoint(setting(env, `${prefix}_ENDPOINT`));
  const apiKey = setting(env, `${prefix}_API_KEY`);
  const deployment = setting(env, `${prefix}_DEPLOYMENT`) || defaults.deployment || '';
  const missing = [
    endpoint ? '' : `${prefix}_ENDPOINT`,
    apiKey ? '' : `${prefix}_API_KEY`,
    deployment ? '' : `${prefix}_DEPLOYMENT`
  ].filter(Boolean);
  return { endpoint, apiKey, deployment, missing, configured: missing.length === 0 };
}

// The optional second deployment of the SAME model in another region.
function azureBackupConfig(env = process.env) {
  return azureConfig(env, 'AZURE_OPENAI_BACKUP');
}

function localEnabled(env) {
  return !['false', 'off', '0', 'no'].includes(setting(env, 'LOCAL_MODEL_ENABLED').toLowerCase());
}

// Each local model has its own best temperature. Unset: none is sent.
function localTemperature(env) {
  const raw = setting(env, 'LOCAL_MODEL_TEMPERATURE');
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 2 ? value : null;
}

// Accepts the server address with or without /v1 or /chat/completions.
function normalizeLocalUrl(value) {
  let url = String(value || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '');
  if (url && !/\/v1$/i.test(url)) url = `${url}/v1`;
  return url;
}

function localConfig(env = process.env) {
  const baseUrl = normalizeLocalUrl(setting(env, 'LOCAL_MODEL_URL'));
  const model = setting(env, 'LOCAL_MODEL_NAME');
  const apiKey = setting(env, 'LOCAL_MODEL_API_KEY');
  const enabled = localEnabled(env);
  const missing = [
    baseUrl ? '' : 'LOCAL_MODEL_URL',
    model ? '' : 'LOCAL_MODEL_NAME',
    apiKey ? '' : 'LOCAL_MODEL_API_KEY'
  ].filter(Boolean);
  return {
    baseUrl,
    model,
    apiKey,
    enabled,
    temperature: localTemperature(env),
    missing,
    configured: enabled && missing.length === 0
  };
}

function maxOutputTokens(env = process.env) {
  const raw = setting(env, 'ESCAPE_POD_MAX_OUTPUT_TOKENS') || setting(env, 'OPENAI_MAX_OUTPUT_TOKENS');
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_MAX_OUTPUT_TOKENS;
  return Math.min(Math.max(parsed, 64), 128000);
}

// ── Flex processing ────────────────────────────────────────────────────────

// Ellivien's Flex choice applies to Azure only when the portal's owner says
// the Azure deployment can take it: GPT-5.6 Sol (or another model on
// Microsoft's Flex list) on a Global Standard deployment.
function azureFlexEnabled(env = process.env) {
  return /^(on|true|yes|1)$/i.test(setting(env, 'AZURE_OPENAI_FLEX'));
}

// One of the page's Flex choices: left out means Standard; anything but
// true or false is refused, as Ellivien's own proxy does.
function flexChoice(payload, field) {
  const value = payload[field];
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new EngineError('invalid_flex', 'Invalid Flex selection', 400);
  return value;
}

function isFlexBody(body) {
  return Boolean(body) && body.service_tier === 'flex';
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

// Safe to show in the browser: what is set up and what is missing. No keys.
function publicStatus(env = process.env) {
  const azure = azureConfig(env);
  const backup = azureBackupConfig(env);
  const local = localConfig(env);
  return {
    engine: configuredEngine(env),
    openai: {
      configured: Boolean(setting(env, 'OPENAI_API_KEY')),
      missing: setting(env, 'OPENAI_API_KEY') ? [] : ['OPENAI_API_KEY']
    },
    azure: {
      configured: azure.configured,
      deployment: azure.deployment,
      host: hostOf(azure.endpoint),
      missing: azure.missing,
      flex: azure.configured && azureFlexEnabled(env),
      backup: backup.configured
        ? { configured: true, deployment: backup.deployment, host: hostOf(backup.endpoint) }
        : { configured: false }
    },
    local: {
      configured: local.configured,
      enabled: local.enabled,
      model: local.model,
      host: hostOf(local.baseUrl),
      missing: local.missing
    }
  };
}

// ── Building a request ─────────────────────────────────────────────────────

// Saved messages can carry the portal's own notes: Ellivien's Password + KV
// page adds a timestamp, and the Lab adds speed-test and setup notes. Models
// take only who said it and what was said (OpenAI refuses anything else), so
// every request gets a copy with just role and content. The saved chat keeps
// its notes.
function providerMessages(messages) {
  return messages.map((message) =>
    message && typeof message === 'object' ? { role: message.role, content: message.content } : message
  );
}

// The portal sends [{ role, content }, …]. Returns the local model's Chat
// Completions body (Azure's is azureBody, below).
function chatBody(messages, env = process.env) {
  if (!Array.isArray(messages)) {
    throw new EngineError('invalid_messages', 'messages must be an array', 400);
  }
  return { messages: providerMessages(messages), max_tokens: maxOutputTokens(env) };
}

// The request for one message. OpenAI's is built by the portal's own
// openai-model-config.js, which sits one folder up from _escape-pod/.
function loadPortalModelConfig() {
  try {
    return require('../openai-model-config.js');
  } catch (error) {
    throw new EngineError(
      'openai_config_missing',
      "The portal's netlify/functions/openai-model-config.js wasn't found next to the Escape Pod's _escape-pod folder, so streamed OpenAI replies can't be built.",
      500,
      'openai'
    );
  }
}

function requestBody(target, payload = {}, env = process.env, deps = {}) {
  if (!Array.isArray(payload.messages)) {
    throw new EngineError('invalid_messages', 'messages must be an array', 400);
  }
  payload = { ...payload, messages: providerMessages(payload.messages) };
  const useFlex = flexChoice(payload, 'useFlex');
  const azureFlex = flexChoice(payload, 'azureFlex');
  if (target.engine === 'azure') {
    const body = azureBody(payload, env, deps);
    if (useFlex || azureFlex) {
      if (!azureFlexEnabled(env)) {
        throw new EngineError(
          'azure_flex_unsupported',
          "Flex isn't turned on for Azure in this portal (AZURE_OPENAI_FLEX), so nothing was sent. Untick “Use Flex processing” to use Standard.",
          400,
          'azure'
        );
      }
      body.service_tier = 'flex';
    }
    return body;
  }
  if (target.engine !== 'openai') return chatBody(payload.messages, env);
  const portal = deps.buildResponseRequest ? null : loadPortalModelConfig();
  const build = deps.buildResponseRequest || portal.buildResponseRequest;
  const request = { messages: payload.messages, reasoningEffort: payload.reasoningEffort, verbosity: payload.verbosity };
  if (!useFlex) return build(request, env);
  // Only a portal whose own openai-model-config.js offers Flex for its model
  // (Ellivien's update of 25 December 2026, with GPT-5.6 Sol) gets a Flex
  // request. An older one would quietly send it at full price.
  const readConfig = deps.getModelConfig || (portal && portal.getModelConfig);
  const config = typeof readConfig === 'function' ? readConfig(env) : null;
  if (!config || config.supportsFlex !== true) {
    throw new EngineError(
      'openai_flex_unsupported',
      "This portal's OpenAI model can't use Flex, so nothing was sent. Turn off Use Flex processing in Display & context to use Standard.",
      400,
      'openai'
    );
  }
  return build({ ...request, useFlex: true }, env);
}

// Azure's body. GPT-5.5 and GPT-5.6 Sol take max_completion_tokens (the cap
// includes their hidden reasoning, as it does on OpenAI), and get the same
// reasoning effort and verbosity the portal would send OpenAI: its own
// openai-model-config.js works them out from OPENAI_MODEL and the menu
// choice, so a model without them gets neither. Without that file, neither
// is sent.
function azureBody(payload, env = process.env, deps = {}) {
  const body = { messages: payload.messages, max_completion_tokens: maxOutputTokens(env) };
  let portal = null;
  try {
    const build = deps.buildResponseRequest || loadPortalModelConfig().buildResponseRequest;
    portal = build({ messages: [], reasoningEffort: payload.reasoningEffort, verbosity: payload.verbosity }, env);
  } catch {
    portal = null;
  }
  if (portal?.reasoning?.effort) body.reasoning_effort = String(portal.reasoning.effort);
  if (portal?.text?.verbosity) body.verbosity = String(portal.text.verbosity);
  return body;
}

function openaiTarget(env) {
  const apiKey = setting(env, 'OPENAI_API_KEY');
  if (!apiKey) throw notConfigured('openai', 'OpenAI', ['OPENAI_API_KEY']);
  return {
    engine: 'openai',
    protocol: 'responses',
    route: 'primary',
    deployment: '',
    timeoutMs: AZURE_TIMEOUT_MS,
    url: OPENAI_RESPONSES_URL,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    backup: null,
    prepareBody(body) {
      return body;
    }
  };
}

// Azure's /openai/v1/ address: the deployment's name goes in `model`, and no
// api-version is needed.
function azureTarget(config, route) {
  return {
    engine: 'azure',
    protocol: 'chat',
    route,
    deployment: config.deployment,
    timeoutMs: AZURE_TIMEOUT_MS,
    url: `${config.endpoint}/openai/v1/chat/completions`,
    headers: { 'Content-Type': 'application/json', 'api-key': config.apiKey },
    backup: null,
    prepareBody(body) {
      const next = { ...body, model: config.deployment };
      for (const field of AZURE_UNSUPPORTED_FIELDS) delete next[field];
      return next;
    }
  };
}

function localTarget(config) {
  return {
    engine: 'local',
    protocol: 'chat',
    route: 'primary',
    deployment: config.model,
    timeoutMs: LOCAL_TIMEOUT_MS,
    url: `${config.baseUrl}/chat/completions`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    backup: null,
    prepareBody(body) {
      const next = { ...body, model: config.model };
      for (const field of LOCAL_UNSUPPORTED_FIELDS) delete next[field];
      if (config.temperature !== null) next.temperature = config.temperature;
      // Strict turn-taking and a layout the model can reuse (local-shaping.cjs).
      // A warm-up (warmup-handler.cjs) leaves out the notes that change.
      const warmup = next.escapePodWarmup === true;
      delete next.escapePodWarmup;
      next.messages = shapeForLocal(next.messages, { warmup });
      return next;
    }
  };
}

function notConfigured(engine, label, missing) {
  return new EngineError(
    `${engine}_not_configured`,
    `${label} is chosen, but it isn't set up yet (missing ${missing.join(', ')}). Add those settings in Netlify, or choose another engine.`,
    503,
    engine,
    { missing }
  );
}

// Where a message for `engine` goes. OpenAI isn't the Pod's job.
function engineTarget(engine, env = process.env) {
  const id = normalizeEngine(engine);
  if (!id) {
    throw new EngineError('unknown_engine', `Unknown engine "${String(engine)}".`, 400);
  }
  if (id === 'openai') return openaiTarget(env);
  if (id === 'local') {
    const config = localConfig(env);
    if (!config.enabled) {
      throw new EngineError(
        'local_disabled',
        'The local model is chosen, but it is turned off (LOCAL_MODEL_ENABLED). Turn it on, or choose another engine.',
        503,
        'local'
      );
    }
    if (!config.configured) throw notConfigured('local', 'The local model', config.missing);
    return localTarget(config);
  }
  const config = azureConfig(env);
  if (!config.configured) throw notConfigured('azure', 'Azure', config.missing);
  const target = azureTarget(config, 'primary');
  const backup = azureBackupConfig(env);
  target.backup = backup.configured ? azureTarget(backup, 'backup') : null;
  return target;
}

function requestInit(target, body, signal) {
  return {
    method: 'POST',
    headers: target.headers,
    // Half an emoji breaks llama.cpp's JSON reader; Azure doesn't mind.
    body: JSON.stringify(target.prepareBody(body), target.engine === 'local' ? wellFormedText : undefined),
    ...(signal ? { signal } : {})
  };
}

// ── Sending ────────────────────────────────────────────────────────────────

async function fetchWithTimeout(url, init = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const parent = init.signal;
  const onParentAbort = () => controller.abort(parent.reason);
  if (parent?.aborted) controller.abort(parent.reason);
  else parent?.addEventListener?.('abort', onParentAbort, { once: true });
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function localUnreachable(detail = '') {
  return jsonResponse(503, {
    error:
      "The local model isn't answering right now. The computer running it may be asleep, or its model server may be off. Wake it and try again, or choose another engine.",
    errorCode: 'local_unreachable',
    engine: 'local',
    ...(detail ? { details: detail } : {})
  });
}

async function discardBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {}
}

const isTimeout = (error) => error?.name === 'AbortError' || error?.name === 'TimeoutError';
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends a Chat Completions request to `target`.
 *   - local: one try. No answer, or the tunnel's own 502/503/504, becomes a
 *     plain "isn't answering" message.
 *   - azure and openai: try; if busy or failing (408/429/5xx), wait briefly
 *     and try once more; if it still fails and a backup is set up (Azure
 *     only), try the backup. A timeout skips the second try and goes
 *     straight to the backup.
 *   - azure: if Azure refuses reasoning_effort or verbosity (a 400 naming
 *     it), the same request goes once more without it, so the model uses its
 *     own default. `options.onSettingsDropped(fields)` hears which.
 * Never switches engine or model. Returns { response, target }, where target
 * is the one that answered (or the last one tried).
 */
async function sendChat(target, firstBody, options = {}) {
  let body = firstBody;
  const fetcher = options.fetcher || fetchWithTimeout;
  const retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;
  const wait = options.wait || pause;
  const timeoutMs = options.timeoutMs || target.timeoutMs;
  const init = () => requestInit(target, body, options.signal);

  if (target.engine === 'local') {
    try {
      const response = await fetcher(target.url, init(), timeoutMs);
      if ([502, 503, 504].includes(response.status)) {
        await discardBody(response);
        return { response: localUnreachable(`HTTP ${response.status}`), target };
      }
      return { response, target };
    } catch (error) {
      if (options.signal?.aborted) throw error;
      return { response: localUnreachable(error.message), target };
    }
  }

  // A Flex request gets one try at the main deployment: Flex's own "busy"
  // goes back to the person, who chooses whether to try again.
  const flex = isFlexBody(body);
  const attempts = flex ? [target] : [target, target, ...(target.backup ? [target.backup] : [])];
  let lastResponse = null;
  let lastTarget = target;
  let lastError = null;
  for (let index = 0; index < attempts.length; index += 1) {
    const current = attempts[index];
    if (index === 1) {
      if (lastError && isTimeout(lastError)) continue;
      await wait(retryDelayMs);
    }
    try {
      const response = await fetcher(
        current.url,
        requestInit(current, body, options.signal),
        options.timeoutMs || (flex ? FLEX_TIMEOUT_MS : current.timeoutMs)
      );
      const refused = current.engine === 'azure' && response.status === 400 ? await refusedSettings(response, body) : [];
      if (refused.length) {
        // Same attempt again, without what Azure refused (once per field).
        body = { ...body };
        for (const field of refused) delete body[field];
        if (typeof options.onSettingsDropped === 'function') options.onSettingsDropped(refused);
        await discardBody(response);
        index -= 1;
        continue;
      }
      if (!RETRYABLE_STATUSES.has(response.status) || index === attempts.length - 1) {
        await discardBody(lastResponse);
        return { response, target: current };
      }
      await discardBody(lastResponse);
      lastResponse = response;
      lastTarget = current;
      lastError = null;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (index === attempts.length - 1) {
        if (lastResponse) return { response: lastResponse, target: lastTarget };
        throw error;
      }
      lastError = error;
    }
  }
  if (lastResponse) return { response: lastResponse, target: lastTarget };
  throw lastError || new Error('Chat request failed');
}

// Which of Azure's optional settings a 400 answer refuses ([] if none).
async function refusedSettings(response, body) {
  const data = await response
    .clone()
    .json()
    .catch(() => ({}));
  const param = String(data?.error?.param || '');
  const message = String(data?.error?.message || '');
  return AZURE_OPTIONAL_FIELDS.filter((field) => body[field] !== undefined && (param === field || message.includes(field)));
}

// ── Answers for the browser ────────────────────────────────────────────────

// A provider rejecting OUR key is a server problem, not a sign-in problem.
function clientStatus(upstreamStatus) {
  const status = Number(upstreamStatus) || 502;
  return status === 401 || status === 403 ? 502 : status;
}

function errorBody(error) {
  return {
    error: error.message,
    errorCode: error.code || 'engine_error',
    engine: error.engine || '',
    ...(error.params ? { params: error.params } : {})
  };
}

// llama.cpp reports errors as { error: { message } }. Its parse errors quote
// the request after "last read:", which can hold private text, so that part
// is dropped.
function localErrorText(error) {
  if (typeof error === 'string') return error;
  const message = typeof error?.message === 'string' ? error.message : '';
  if (!message) return '';
  const short = message.split('; last read:')[0].trim();
  const capped = short.length > 300 ? `${short.slice(0, 300).trimEnd()}…` : short;
  return `The local model turned the message down: ${capped}`;
}

// Non-secret details about who answered.
function publicMetadata(target, responseModel = '') {
  return {
    engine: target.engine,
    route: target.route || 'primary',
    deployment: target.deployment || '',
    model: String(responseModel || '')
  };
}

module.exports = {
  ENGINE_IDS,
  AZURE_UNSUPPORTED_FIELDS,
  AZURE_OPTIONAL_FIELDS,
  LOCAL_UNSUPPORTED_FIELDS,
  EngineError,
  normalizeEngine,
  configuredEngine,
  azureConfig,
  azureBackupConfig,
  localConfig,
  maxOutputTokens,
  providerMessages,
  azureFlexEnabled,
  isFlexBody,
  publicStatus,
  chatBody,
  azureBody,
  requestBody,
  engineTarget,
  requestInit,
  fetchWithTimeout,
  sendChat,
  clientStatus,
  errorBody,
  localErrorText,
  publicMetadata
};
