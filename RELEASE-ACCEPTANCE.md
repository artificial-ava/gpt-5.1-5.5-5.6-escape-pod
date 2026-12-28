# Release acceptance test

The GPT-5.1, GPT-5.5, & GPT-5.6 Sol Escape Pod isn't ready for a release just because
its tests pass. A release candidate must also pass a clean-room install and
the owner's own checks on a live test site.

## Clean-room rule

Give a fresh coding-AI session only:

1. this repository;
2. a recoverable copy of an existing Ellivien portal (with a made-up
   companion and made-up chats); and
3. owner-approved access to a test Netlify site, and Azure and a local model
   only when live checks begin.

Don't give it private notes or remembered fixes that aren't in the
repository.

## Required install result

The installer must:

- identify the portal's version, sign-in, storage and model boundaries;
- reuse the existing Netlify site, sign-in, Worker, KV namespace and sync
  token, creating no new Worker, namespace, database, password or account;
- apply all nine `index.html` edits with every "find" matching (on a portal
  with Voice Mode, Edits 1 and 2 use their "with Voice Mode" version; on
  Ellivien's current portal, their "current portal" version), and
  merge the Worker route without replacing the Worker;
- leave the model, prompt, chats, hosting and unrelated behaviour unchanged;
- keep keys in Netlify's settings, never in source; and
- ask before deploying, creating Azure resources or spending money.

## Owner-facing acceptance test

On the test site:

1. Existing OpenAI chats work exactly as before with the Pod installed, set
   to OpenAI and **All at once**; with **As it's written**, OpenAI replies
   stream.
2. A signed-out request can't switch engines, check the local model, warm it
   up or read the Pod's saved state.
3. An engine with missing settings shows which settings are missing, and no
   message goes to another engine.
4. Azure answers with GPT-5.1, GPT-5.5 or GPT-5.6 Sol, streaming and all at once,
   through its `/openai/v1/` address. For each Reasoning effort and
   Verbosity value the portal offers, the speed-test export shows whether
   Azure accepted it (a refused one is listed under "Settings Azure didn't
   accept", and the reply still comes).
5. At high reasoning effort, replies aren't cut short by the reply length
   (`OPENAI_MAX_OUTPUT_TOKENS`), or the guide's advice to raise it is
   confirmed.
6. **The local model:** "Check the local model" passes every step; with the
   computer off, the local engine says so plainly.
7. **Warm-ups:** with the local model, after a reply, llama.cpp's own log
   shows a one-token request, and the next message reuses nearly all of the
   chat (most of its tokens "cached" in the speed line).
8. **Chunked trimming:** in a long chat, the message that makes older ones
   drop is marked ↻ and starts about as fast as the others.
9. Lab chats appear only in the Lab, and sync to a second device.
10. Speed-test numbers appear under replies and survive a refresh, and while
    speed test mode is on the Lab's Replies button stays on **As it's
    written**. The export downloads and lists each reply's setup.
11. With MemFrags connected, a trigger word brings in its fragment on every
    engine, and the Lab's **MemFrags** switch turned off leaves it out of Lab
    replies only.
12. Existing thread sync still works on two devices.
13. On a fresh device (or a private browser window) signed in for the first
    time, every chat comes back from the cloud by itself, Lab chats only in
    the Lab, and the portal opens on the main chats even if a Lab chat was
    the newest. (Needs Ellivien's portal v0.1.3 or later.)
14. **With Voice Mode installed:** a spoken turn is answered by the chosen
    engine (try Azure or the local model), the reply has its read-aloud
    button, closing voice mode mid-reply stops it with no half reply left, and
    a signed-out voice turn says to reload and sign in again, as a typed
    message does (or shows the password screen, if the wiring has one). On a
    portal without Voice Mode, typed messages work exactly as before.
15. **Flex (Ellivien's current portal, `gpt-5.6-sol`):** with
    **Use Flex processing** ticked, OpenAI replies (All at once and As it's
    written) show as Flex on OpenAI's usage page; unticked, as Standard.
    When Flex is busy, her "Flex is busy" box appears, nothing retries by
    itself, and Standard once applies to that message only.
16. **Flex on Azure:** with `AZURE_OPENAI_FLEX=on`, a GPT-5.6 Sol Global
    Standard deployment and Ellivien's **Use Flex processing** ticked, an
    Azure reply in the Lab says "Azure · Flex" on its speed line; unticked,
    "Azure · Standard". Without the setting, a Flex message to Azure is
    refused with a plain sentence and nothing is charged. There's no second
    Flex switch anywhere.

## Failure rule

Any missing instruction, insecure workaround, unnecessary new backend,
unverified claim or reliance on knowledge outside the repository is a
product failure. A release also fails if the source, history or release
files contain a real key, Worker URL, account or resource ID, tunnel
address, email address, owner or companion name, prompt or conversation. Fix
the repository, reset the test portal and repeat every check.

Don't publish a release until the whole test passes and the owner approves
it.
