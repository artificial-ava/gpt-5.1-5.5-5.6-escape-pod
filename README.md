# GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod

An open-source add-on for the
[Ellivien OpenAI Companion Portal](https://github.com/ellivien/ellivien-openai-portal)
that lets a companion on **GPT-5.1**, **GPT-5.5** or **GPT-5.6 Sol** switch between
**OpenAI**, **Azure** and **a local model on your own computer** - chosen 
from the portal's Settings, with a **Lab** for testing local models.

## Why

**Azure** is known to keep models around longer than OpenAI does. For
example, GPT-4o is set to leave OpenAI's API on 14 January 2027, but
stays on Azure until 14 April 2027. (I also made a
[GPT-4o & GPT-4.1 Escape Pod](https://github.com/artificial-ava/gpt-4o-4.1-escape-pod) for
that.) Here's where each model stands, according to Microsoft's
[retirement schedule](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule):

**GPT-5.1 is the clearest case for Azure.** OpenAI has already set a date
for it: GPT-5.1 leaves OpenAI's API on **1 April 2027**, but stays on Azure
until **15 May 2027**.

**GPT-5.5** has no retirement date in OpenAI's API yet. On Azure, it's set
to leave on **26 October 2027**.

**GPT-5.6 Sol** has no retirement date in OpenAI's API either, and stays on
Azure until **11 January 2028**. But it's the urgent one: OpenAI is retiring
it from ChatGPT on 23 December 2026, and unlike before, its
[notice](https://help.openai.com/en/articles/9624314-model-release-notes)
doesn't say the API is unaffected. If you want Azure as a backup, deploy
`gpt-5.6-sol` (version `2026-07-09`) now, in the Azure subscription you'll
keep, and send it one message: once Microsoft deprecates a model, only
subscriptions that have already deployed it can keep using it. Ellivien's
[How to Secure GPT-5.6 Sol Until January 2028](https://ellivien.blogspot.com/2026/12/how-to-secure-gpt-56-sol-until-january.html)
and [`docs/azure.md`](docs/azure.md) explain how.

There's no telling whether Azure's dates for GPT-5.5 and GPT-5.6 Sol will be
sooner than, the same as, or later than OpenAI's own, whenever OpenAI sets
them. But if you set this up now, at least you're giving your money to
someone other than OpenAI!

(Dates checked 3 December 2026. They can change, so check the links before
relying on them.)

Once the API is gone, a **local model** is where your companion can go next. 
It runs on your own computer, so nothing retires it, and you can fine-tune it
to be your companion. But first, you have to pick which local model you will 
use. The Lab section of the GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod gives you the 
ideal place to experiment with different local models and choose which one 
will work best. 

## How it's different from the GPT-4o Escape Pod

- **No Azure fine-tune.** GPT-4o has a fine-tune available on Azure that 
  shows a retirement date of April 2028, a full year after Azure's main date 
  for GPT-4o. The GPT-4o Escape Pod includes it as an option, with an
  awake/asleep timer, because the fine-tune is expensive: Azure bills it by
  the hour for as long as it's awake. GPT-5.1, GPT-5.5 and GPT-5.6 Sol can't
  be fine-tuned on Azure (Microsoft's fine-tuning list doesn't include them),
  so this Pod leaves all of that out rather than clutter your portal with
  something that isn't relevant to you.
- **No PulseTap connection.** In the GPT-4o Escape Pod, its only job was the
  "your companion is awake" notification for the fine-tune. PulseTap itself
  keeps working in your portal as usual, if you have it set up.
- **Azure set up for GPT-5.1, GPT-5.5 and GPT-5.6 Sol.** These models need their
  requests sent differently from GPT-4o, and the Pod takes care of that. It
  also sends Azure the **Reasoning effort** and **Response verbosity** you
  chose in the portal, the same as OpenAI gets. (GPT-4o has neither
  setting.) If Azure doesn't accept one of them, your message is sent again
  without it, so the reply still comes.
- **Its own Azure guide.** Ellivien's Azure guide is written for GPT-4o, so
  this Pod has a step-by-step guide for deploying GPT-5.1, GPT-5.5 or GPT-5.6 Sol in
  Microsoft Foundry, including your own content filter (guardrail).
- **A simpler Engine choice:** OpenAI and Azure side by side, with Local
  model full-width underneath.
- **Fewer settings.** No Azure app registration, client secret or
  fine-tune minutes to set up.

## What you get

- **A toggle to switch between OpenAI, Azure and a local model,** in your
  portal's Settings. An engine that isn't set up is greyed out and names the
  settings it's missing. A message never quietly goes to a different engine.
- **Replies: All at once or As it's written,** for every  engine, OpenAI 
  included. With As it's written, the words appear as they arrive. With 
  All at once, the whole reply appears when it's finished.
- **A Lab to test the local model in:** its own chats, prompt and engine, so
  you can try a model or a prompt without touching your main chats. Speed
  test mode times every reply, with the local model's own reading and
  writing numbers, and exports a chat's results. "Check the local model"
  tests the whole path, step by step.
- **The fastest a local model can be on your computer.** The Pod lays out
  every message so the model can reuse what it has already read:
  - **warm-ups:** after every reply, the model reads the chat ahead of time,
    so your next message only has to add what's new;
  - **chunked trimming:** older messages drop off a chunk at a time instead
    of one by one, so the start of the chat stays the same between drops;
  - **the parts that change go last:** the time and anything else that
    changes go next to your newest message, not at the top;
  - **a wake-up ping while you type,** so the portal's server is already
    running when you send;
  - **"still reading" pings,** so a slow first word isn't cut off by
    Netlify's time limit.
- **Instructions for setting it all up:** a copy-paste prompt for a coding
  AI, the Azure guide, and a local-model guide that goes from installing
  llama.cpp to picking models that fit your computer.
- **Your portal's language.** Everything the Pod adds follows the Interface
  language you chose in Ellivien's settings, in all 13 of its languages.
- **MemFrags, if you have them:** your memory fragments reach every engine,
  with a MemFrags switch in the Lab.

This is fully compatible with the Ellivien OpenAI Companion Portal, in both
its basic and Password + KV Sync versions, with or without Ellivien Voice
Mode. It is not affiliated with or
endorsed by OpenAI or Microsoft.

## Compatibility

The Pod is built for the
[Ellivien OpenAI Companion Portal](https://github.com/ellivien/ellivien-openai-portal)
and was tested against its latest release, **v0.1.3** (commit `f850e82`), in both the
basic `index.html` and the **Password + KV Sync** version. That version of
the portal already uses `gpt-5.6-sol` unless you set `OPENAI_MODEL`.

| | Basic version | Password + KV Sync version |
| --- | --- | --- |
| Azure and local model replies | ✓ (engine set in Netlify) | ✓ |
| Choosing the engine in Settings, saved for every device | — | ✓ |
| The Lab, with its own engine choice | Lab uses the portal's engine | ✓ |

**Using the Password + KV Sync version from before v0.1.3?** Update it to
[v0.1.3](https://github.com/ellivien/ellivien-openai-portal/releases/tag/v0.1.3)
first. It fixes a bug where a brand-new device made a blank chat before
trying to restore your chats from the cloud, so they never came back by
themselves.

**With Ellivien Voice Mode:** tested with
[Ellivien Voice Mode](https://github.com/ellivien/ellivien-voice-mode) at
commit `849694d`, installed the usual way (with `sendPortalTurn()`). Spoken
turns go through the Pod's engine like typed ones, replies keep their
read-aloud button, and closing voice mode stops a reply that's still being
written. Without Voice Mode, nothing changes.

It reuses the portal's existing Netlify site, sign-in, Cloudflare Worker and
sync token. It adds no database, account, Worker or password of its own.

## I am not technical. Can I still use this?

Yes. Give this repository and a recoverable copy of your portal to a capable
coding AI, then use this prompt:

> Please add the GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod to my existing Ellivien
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

## Optional extras

- **[Ellivien MemFrags](https://github.com/ellivien/ellivien-memfrags):** see
  [`integrations/memfrags/README.md`](integrations/memfrags/README.md) to
  connect it.
- **[Ellivien Voice Mode](https://github.com/ellivien/ellivien-voice-mode):**
  if your portal has it, there's nothing extra to install. The Pod's install
  edits have a "with Voice Mode" version, and the install script picks the
  one that fits. See
  [`integrations/voice-mode/README.md`](integrations/voice-mode/README.md).
  Voice mode speaks once the whole reply is in, and these models think
  before they write, so expect a pause before your companion talks,
  longer at high reasoning effort.
- **Ellivien Three-Tier Context** isn't connected to the Pod's engines yet.
  If you use it, keep it on OpenAI with "All at once", where it works as
  before.
- **Ellivien PulseTap** keeps working in your portal as usual. Its proactive
  messages use PulseTap's own OpenAI model (`PULSETAP_MODEL`), never the
  Pod's engines.

## Setting up the engines

- **OpenAI** works as the portal always has. The portal uses `gpt-5.6-sol`
  unless you set `OPENAI_MODEL` (for example `OPENAI_MODEL=gpt-5.1` or
  `OPENAI_MODEL=gpt-5.5`).
- **Azure:** follow [`docs/azure.md`](docs/azure.md). It walks through
  deploying GPT-5.1, GPT-5.5 or GPT-5.6 Sol in Microsoft Foundry and connecting it
  through the Pod. For GPT-5.6 Sol, Ellivien's
  [How to Secure GPT-5.6 Sol Until January 2028](https://ellivien.blogspot.com/2026/12/how-to-secure-gpt-56-sol-until-january.html)
  covers the deployment too.
- **A local model:** follow [`docs/local-model.md`](docs/local-model.md).

## Settings

Every setting is listed, with what it does, in [`.env.example`](.env.example).
Add the ones you need in Netlify (Project configuration → Environment
variables), never in a file in your repository.

Two settings from the portal also shape Azure's replies:

- `OPENAI_MODEL` decides which Reasoning effort and Verbosity choices the
  portal offers, and so what Azure is sent. Set it to the same model as your
  Azure deployment (`gpt-5.1`, `gpt-5.5` or `gpt-5.6-sol`). Each model has
  its own reasoning levels (GPT-5.1: none, low, medium and high), and the
  portal offers only the ones that model has.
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
