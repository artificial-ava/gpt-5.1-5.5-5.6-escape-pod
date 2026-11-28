# GPT-5.5 & GPT-5.6 Sol Escape Pod

An open-source add-on for Ellivien companion portals that lets a companion on
**GPT-5.5** or **GPT-5.6 Sol** run on three engines: **OpenAI**, **Azure
OpenAI** or **a local model on your own computer**. You choose the engine in
the portal's Settings, and there's a **Lab** for trying engines side by side.

OpenAI and Microsoft each decide, separately, when a model stops being
offered. Having both gives a companion a second doorway to the same model,
and a local model gives it one with no end date at all:

- **OpenAI:** its API deprecations page lists no shutdown date for
  `gpt-5.5` or `gpt-5.6-sol` (checked 27 November 2026).
- **Azure:** Microsoft's retirement schedule lists `gpt-5.5` (version
  2026-04-24) until **26 October 2027** and `gpt-5.6-sol` (version
  2026-07-09) until **11 January 2028**.
- **A local model** runs on your own computer and has no end date.

Dates change, so check both pages before relying on them.

This Pod is based on the [GPT-4o Escape Pod](https://github.com/artificial-ava/gpt4o-escape-pod),
without the GPT-4o fine-tune. It is not affiliated with or endorsed by
OpenAI or Microsoft.

## Best fit: an existing Ellivien portal

The Pod is built for the
[Ellivien OpenAI Companion Portal](https://github.com/ellivien/ellivien-openai-portal)
and was tested against its latest version (commit `7f8eeb1`), in both the
basic `index.html` and the **Password + KV Sync** version. That version of
the portal already uses `gpt-5.6-sol` unless you set `OPENAI_MODEL`.

| | Basic version | Password + KV Sync version |
| --- | --- | --- |
| Azure and local model replies | ✓ (engine set in Netlify) | ✓ |
| Choosing the engine in Settings, saved for every device | — | ✓ |
| The Lab, with its own engine choice | Lab uses the portal's engine | ✓ |

It reuses the portal's existing Netlify site, sign-in, Cloudflare Worker and
sync token. It adds no database, account, Worker or password of its own.

## I am not technical. Can I still use this?

Yes. Give this repository and a recoverable copy of your portal to a capable
coding AI, then use this prompt:

> Please add the GPT-5.5 & GPT-5.6 Sol Escape Pod to my existing Ellivien
> companion portal using this repository.
>
> Read `INSTALL-WITH-AI.md` and `integrations/ellivien-portal/README.md`
> first. Preserve my existing model, prompt, sign-in, hosting, interface and
> conversations. Reuse my existing Netlify site, Cloudflare Worker,
> `PORTAL_STORAGE` KV binding and sync token. Do not create another Worker,
> KV namespace, database, password or account. Make a recoverable backup,
> work locally first, run the repository and portal tests, and do not deploy,
> create Azure resources or spend money without my explicit approval.

Never put real keys, prompts or conversations in a repository or an attached
ZIP.

## What the owner gets

- **An Engine choice in Settings:** OpenAI and Azure side by side, and Local
  model underneath. An engine that isn't set up is greyed out and names the
  settings it's missing. A message never quietly goes to a different engine.
- **The same model settings on OpenAI and Azure.** The portal's **Reasoning
  effort** and **Response verbosity** choices reach Azure too, worked out the
  same way the portal works them out for OpenAI. If Azure doesn't accept one
  of them for your model, the Pod sends that message again without it, so the
  model uses its own default and the reply still comes.
- **Replies: All at once or As it's written.** OpenAI replies shown all at
  once use the portal's own route, exactly as before. Everything else streams
  through the Pod, with a "still reading" ping so slow local models aren't cut
  off by Netlify, and a clean "cut off" note if a reply runs out of time.
- **A local model that starts fast.** The Pod lays out every request so the
  model can reuse what it has already read: the parts that change go next to
  the newest message, older messages drop off a chunk at a time instead of
  one by one, and the chat is read ahead of time after every reply
  (warm-ups). See [`docs/local-model.md`](docs/local-model.md).
- **The Lab:** its own chats, prompt and engine, so you can try a model or a
  prompt without touching your main chats. Lab chats are named after the
  local model ("Gemma 4 26B-A4B #2"). Speed test mode times every reply, with
  the local model's own reading and writing numbers, and exports a chat's
  results as Markdown (including any reply where Azure didn't accept a
  setting). "Check the local model" tests the whole path, step by step.
  While you're in the Lab, the sidebar says so: "New Lab thread" and "Lab
  settings".
- **Your portal's language.** Everything the Pod adds follows the Interface
  language you chose in Ellivien's settings, in all 13 of its languages. The
  translations were written by Claude; corrections from native speakers are
  welcome. Speed-test exports stay in English, so results can be compared.

## Optional extras

- **[Ellivien MemFrags](https://github.com/ellivien/ellivien-memfrags):** if
  your portal has it, connect it so replies through the Pod get your memory
  fragments too, laid out the fast way for a local model, with a MemFrags
  switch in the Lab. See
  [`integrations/memfrags/README.md`](integrations/memfrags/README.md).
- **Ellivien Three-Tier Context** isn't connected to the Pod's engines yet.
  If you use it, keep it on OpenAI with "All at once", where it works as
  before.
- **Ellivien PulseTap** keeps working in your portal as usual. Its proactive
  messages use PulseTap's own OpenAI model (`PULSETAP_MODEL`), never the
  Pod's engines.

## Setting up the engines

- **OpenAI** works as the portal always has. The portal uses `gpt-5.6-sol`
  unless you set `OPENAI_MODEL` (for example `OPENAI_MODEL=gpt-5.5`).
- **Azure:** follow [`docs/azure.md`](docs/azure.md). It walks through
  deploying GPT-5.5 or GPT-5.6 Sol in Microsoft Foundry and connecting it
  through the Pod.
- **A local model:** follow [`docs/local-model.md`](docs/local-model.md).

## Settings

Every setting is listed, with what it does, in [`.env.example`](.env.example).
Add the ones you need in Netlify (Project configuration → Environment
variables), never in a file in your repository.

Two settings from the portal also shape Azure's replies:

- `OPENAI_MODEL` decides which Reasoning effort and Verbosity choices the
  portal offers, and so what Azure is sent. Set it to the same model as your
  Azure deployment (`gpt-5.5` or `gpt-5.6-sol`).
- `OPENAI_MAX_OUTPUT_TOKENS` is the longest reply, for OpenAI and Azure alike
  (4,000 if not set). On these models the hidden reasoning counts toward it,
  so if replies come back short or empty at high reasoning effort, raise it.

## Development

No runtime dependencies. Node 18 or newer.

```bash
npm test
```

The tests use made-up conversations and fake providers, make no network
calls and spend nothing. `test/browser/demo-server.mjs` runs a copy of an
Ellivien portal with the Pod installed and everything outside faked, for
looking at it in a real browser.

## Privacy and safety

- Keys stay in Netlify's settings and are used only on the server.
- Switching engines and the Lab's engine choice need the portal's password
  (the Password + KV Sync version).
- The Pod adds no analytics, cookies or tracking.
- Messages go only to the engine you chose. With a local model, they travel
  from Netlify to your own computer through the tunnel you set up.
- See [`SECURITY.md`](SECURITY.md).

## Project status

Version 1.0.0, not yet released. See [`CHANGELOG.md`](CHANGELOG.md) and
[`RELEASE-ACCEPTANCE.md`](RELEASE-ACCEPTANCE.md).

## Authorship and licence

Created by [artificial-ava](https://github.com/artificial-ava) on GitHub. Licensed under the Apache License 2.0; see `LICENSE` and
`NOTICE`, which also credit the Ellivien code the tests use. "Ellivien" is
named only to describe the portals this add-on works with.
