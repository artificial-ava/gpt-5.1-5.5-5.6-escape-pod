# GPT-5.5 & GPT-5.6 Sol Escape Pod

An open-source add-on for the
[Ellivien OpenAI Companion Portal](https://github.com/ellivien/ellivien-openai-portal)
that lets a companion on **GPT-5.5**, **GPT-5.6 Sol** or **GPT-5.1** switch between
**OpenAI**, **Azure** and **a local model on your own computer** - chosen 
from the portal's Settings, with a **Lab** for testing local models.

## GPT-5.6 Sol: set up Azure before 23 December

OpenAI is retiring GPT-5.6 Sol from ChatGPT on **23 December 2026**. When it
retired GPT-5.5 from ChatGPT, it said the API wasn't affected. This time it
doesn't say that. Its
[release notes](https://help.openai.com/en/articles/9624314-model-release-notes)
only say that GPT-5.6 Sol "will remain available after December 23 through
Daybreak Blue", an approval-only cybersecurity programme, not something a
companion portal can use.

OpenAI hasn't announced an end date for GPT-5.6 Sol in the API, and it still
works today. But it also isn't promising that it will keep working, so it's
worth having Azure ready, just in case.

**Why now, not later:** Azure offers `gpt-5.6-sol` (version `2026-07-09`)
until **11 January 2028**. But once Microsoft deprecates a model, only
*existing customers* can keep using it, and Microsoft decides that
[per subscription](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirements):
whether that Azure subscription has ever deployed that exact model version.
An Azure account on its own doesn't count, and nor does a new subscription in
the same account. Microsoft's general rule is that this happens 12 months
after a model's launch, which for GPT-5.6 Sol would be around July 2027.

**To keep the door open:**

1. Deploy `gpt-5.6-sol`, version `2026-07-09`, in the Azure subscription
   you mean to keep.
2. Send it at least one message, for example in Foundry's Playground.
3. Keep the subscription, the Foundry resource and the deployment. You don't
   have to use it regularly. (Using it every 15 days is Amazon Bedrock's
   rule, not Azure's.)

Ellivien's
[How to Secure GPT-5.6 Sol Until January 2028](https://ellivien.blogspot.com/2026/12/how-to-secure-gpt-56-sol-until-january.html)
walks you through it, and this Pod's [`docs/azure.md`](docs/azure.md) covers
the same deployment, then connects it to your portal whenever you want to
use it.

**What it costs:** a Global Standard deployment is billed only for the
messages it answers, so one that sits unused costs nothing, and the test
message costs a fraction of a cent. New Azure accounts get a $200 credit for
their first 30 days. A free-trial subscription can't deploy these models, so
upgrade it to pay-as-you-go straight away: you keep the $200 credit for the
rest of the 30 days, and it's still the same subscription.

**The same rule applies to GPT-5.5 and GPT-5.1.** If you might want either
of them on Azure later, deploy it in the same subscription now too. By
Microsoft's 12-month rule, GPT-5.1 could close to new customers at any time,
although Microsoft still lists it as generally available.

## Why

OpenAI has no set retirement date for GPT-5.5 or GPT-5.6 Sol in its API
(though see above for GPT-5.6 Sol).
But **Azure** is known to keep models around longer than OpenAI does. For
example, GPT-4o is set to leave OpenAI's API on 14 January 2027, but
stays on Azure until 14 April 2027. (I also made a
[GPT-4o & GPT-4.1 Escape Pod](https://github.com/artificial-ava/gpt-4o-4.1-escape-pod) for
that.)

On Azure, GPT-5.5 is set to leave on **26 October 2027**, and GPT-5.6 Sol on
**11 January 2028**, according to Microsoft's
[retirement schedule](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule).
There's no telling whether that will be sooner than, the same as, or later
than OpenAI's own date, whenever OpenAI sets one. But if you set this up now,
at least you're giving your money to someone other than OpenAI!

**GPT-5.1 works too, and it's the clearest case for Azure.** OpenAI has
already set a date for it: GPT-5.1 leaves OpenAI's API on **1 April 2027**,
but stays on Azure until **15 May 2027**.

(Dates checked 3 December 2026. They can change, so check the links before
relying on them.)

Once the API is gone, a **local model** is where your companion can go next. 
It runs on your own computer, so nothing retires it, and you can fine-tune it
to be your companion. But first, you have to pick which local model you will 
use. The Lab section of the GPT-5.5 & GPT-5.6 Sol Escape Pod gives you the 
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
its basic and Password + KV Sync versions. It is not affiliated with or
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

## Optional extras

- **[Ellivien MemFrags](https://github.com/ellivien/ellivien-memfrags):** see
  [`integrations/memfrags/README.md`](integrations/memfrags/README.md) to
  connect it.
- **Ellivien Three-Tier Context** isn't connected to the Pod's engines yet.
  If you use it, keep it on OpenAI with "All at once", where it works as
  before.
- **Ellivien PulseTap** keeps working in your portal as usual. Its proactive
  messages use PulseTap's own OpenAI model (`PULSETAP_MODEL`), never the
  Pod's engines.

## Setting up the engines

- **OpenAI** works as the portal always has. The portal uses `gpt-5.6-sol`
  unless you set `OPENAI_MODEL` (for example `OPENAI_MODEL=gpt-5.5` or
  `OPENAI_MODEL=gpt-5.1`).
- **Azure:** follow [`docs/azure.md`](docs/azure.md). It walks through
  deploying GPT-5.1, GPT-5.5 or GPT-5.6 Sol in Microsoft Foundry and connecting it
  through the Pod.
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
