# Install the GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod with your coding AI

This guide is for the coding AI doing the work. The portal owner should not
have to merge code or set up infrastructure by hand.

## Supported target

An existing
[Ellivien OpenAI Companion Portal](https://github.com/ellivien/ellivien-openai-portal),
either the basic version or the Password + KV Sync version, deployed on
Netlify. The Pod was tested against its release **v0.1.3** (commit `f850e82`)
and its current release, **v0.1.5** (commit `bf323af`). Use v0.1.3 or
later: it fixes the Password + KV Sync version's first-device cloud restore. The portal may also have
[Ellivien Voice Mode](https://github.com/ellivien/ellivien-voice-mode)
(tested at commits `618e45c` and `849694d`).

Reuse the portal's existing:

- Netlify site and functions folder;
- password sign-in and session secret (Password + KV Sync version);
- Cloudflare Worker, `PORTAL_STORAGE` KV binding, `CLOUDFLARE_SYNC_WORKER_URL`
  and `CLOUDFLARE_SYNC_TOKEN` (Password + KV Sync version); and
- `openai-model-config.js`, which the Pod uses to build OpenAI requests
  exactly as the portal does.

Do not create another Worker, KV namespace, database, password, account or
Escape Pod–specific secret.

## Before changing anything

1. Read this repository: `README.md`,
   `integrations/ellivien-portal/README.md`, the edit files next to it,
   `.env.example`, and the tests.
2. Inspect the real portal. Confirm which version it is, how it signs in,
   where it stores chats, and which model and engine it uses today. Check
   whether it has Voice Mode (`voice-mode/portal-voice.js` and usually a
   `sendPortalTurn()` function in `index.html`): if so, Edits 1 and 2 use a
   Voice Mode version when one fits its wiring, or are made by hand
   (`integrations/voice-mode/README.md`).
3. Explain to the owner which files you'll add or change and what each
   engine will need from them (keys, an Azure resource, a computer for the
   local model). If the owner has already told you to go ahead, say this in
   a few lines and carry on; list every change in your report afterwards. If the portal already has the GPT-4o Escape Pod, this Pod
   replaces its files; the nine `index.html` edits and the Worker route stay
   as they are.
4. Make a recoverable backup, branch or copy.
5. Preserve the owner's model, prompt, sign-in, hosting, chats, interface and
   anything unrelated.
6. Don't deploy, publish, deploy the Worker, create Azure resources or spend
   money without the owner's explicit approval.

Never copy real keys, passwords, Worker URLs, account or resource IDs, email
addresses, prompts, companion names or conversations into this repository, a
test, an issue or a ZIP. Use made-up values.

## Install

Follow `integrations/ellivien-portal/README.md`:

Do steps 1 to 3 for both pages: the basic portal and its
`Password + KV Sync - Activate Later/` folder.

1. Copy the server files into the portal's `netlify/functions/`.
2. Copy `src/browser/escape-pod.js` next to `index.html`, with the Pod's
   `LICENSE` and `NOTICE` as `ESCAPE-POD-LICENSE` and `ESCAPE-POD-NOTICE`.
3. Apply the nine `index.html` edits with `scripts/apply-index-edits.mjs`. If
   any "find" text doesn't match, stop and tell the owner: the page has
   changed since the Pod was written. Don't force it.
4. Password + KV Sync version: merge the Worker route into the existing
   Worker's authenticated `/api/*` section. Don't replace the Worker.
5. List the Netlify settings the owner's chosen engines need (from
   `.env.example`), and let the owner add the real values themselves.

Optional:

- **MemFrags** (only if the portal already has it working): follow
  `integrations/memfrags/README.md`.
- **Voice Mode:** nothing extra to install; see
  `integrations/voice-mode/README.md`. Voice Mode is wired differently in
  each portal: if the script stops at Edit 1 or 2, make those two by hand as
  that page describes, run the script with `--skip=1,2` for the rest, and
  tell the owner which you did by hand. If the script says Voice Mode's glue
  would delete a cancelled turn's recording, make the one-line change it
  shows.
- **PulseTap:** nothing to install. To keep Lab chats out of PulseTap, the
  portal's function that adds a PulseTap to a chat must be named
  `addPulseTapMessageToCurrentThread`; see "Ellivien PulseTap" in the
  README.
- **Azure:** walk the owner through `docs/azure.md` in their own Azure
  account. Make sure `OPENAI_MODEL` names the same model as their Azure
  deployment (`gpt-5.1`, `gpt-5.5` or `gpt-5.6-sol`), since it decides the reasoning
  effort and verbosity Azure is sent. Suggest `AZURE_OPENAI_FLEX=on` only if
  the owner wants Flex and their deployment is GPT-5.6 Sol on Global
  Standard.
- **A local model:** walk the owner through `docs/local-model.md` on their
  own computer.
- **Three-Tier Context** isn't connected to the Pod's engines yet. Don't try
  to connect it; tell the owner it keeps working with OpenAI and "All at
  once".

## Verification

Run `npm test` in this repository and the portal's own tests (one of the
portal's tests needs a one-line update after Edit 1, and its release
packager always needs the Pod's files listed: see "Ellivien's own tests and
release zip" in `integrations/ellivien-portal/README.md`). Then, on a
local copy or an owner-approved preview, complete the checks at the end of
`integrations/ellivien-portal/README.md` (and the extras' checks, if
installed). Show the owner the results and the exact files changed.

Don't call the install complete because the tests pass. Ordinary OpenAI
chat, each engine the owner set up, sign-in, and thread sync on two devices
must all be checked together.

## Azure costs

Azure bills each message by its tokens, and the models' hidden reasoning is
billed as output, so a higher Reasoning effort costs more. Before the owner
starts, make sure they know the current price for their model and have
considered a budget alert (`docs/azure.md` covers both).

## Attribution

Keep the Pod's `LICENSE` and `NOTICE` with any copied files. In a portal,
which has its own, copy them as `ESCAPE-POD-LICENSE` and `ESCAPE-POD-NOTICE`.
