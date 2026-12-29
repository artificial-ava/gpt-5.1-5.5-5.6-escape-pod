# Optional: Ellivien PulseTap with the Escape Pod

**Only if your portal already has [Ellivien PulseTap](https://github.com/ellivien/ellivien-pulsetap)
working.** Without PulseTap, skip this page: the Pod works without it.

There's nothing to install. PulseTap keeps working in your portal as usual,
and the Pod does one thing for it: it keeps the Lab out.

## What the Pod does: the Lab stays out of PulseTap

The Lab is for testing: its chats can use their own prompt and engine, so
they may or may not be your companion.
PulseTap remembers the chat you're in, so without this, a Lab test chat could
shape a PulseTap, and a PulseTap could land in a Lab chat. With the Pod:

- **While you're in the Lab, PulseTap keeps the last normal chat it saw.** Its
  next message is based on that chat, never on a Lab test.
- **A PulseTap never lands in a Lab chat.** If one would, it goes to your most
  recently used normal chat instead. With no normal chat at all, it isn't
  added: open a normal chat, then add it from PulseTap's inbox.

One side effect: chatting in the Lab doesn't count as chatting for PulseTap,
so it may reach out while you're testing, as it might while you're away. Its
message still goes to a normal chat.

## The one thing an install needs: two names

PulseTap's own code isn't changed. The Pod steps in front of two of its steps
in the page, and only in the Lab. It finds them by name:

- `queuePulseTapContextSync()`, the name PulseTap's guide gives the step that
  saves the recent chat.
- `addPulseTapMessageToCurrentThread(pulseTap)`, the step that adds a PulseTap
  from the inbox to a chat. **PulseTap's guide leaves this one to each
  install, so when installing PulseTap, use this name:** a global function
  (not inside a module) that adds the PulseTap to the chat named by
  `pulseTap.threadId`, or to the open chat when that chat doesn't exist. The
  Pod changes `pulseTap.threadId` to send a PulseTap away from the Lab. If
  PulseTap is already installed under another name, rename it.

If an install names them differently, nothing breaks, but the Lab isn't kept
out of that step.

## What doesn't change

- **PulseTap's messages come from PulseTap's own OpenAI model**
  (`PULSETAP_MODEL`), not from the engine chosen in Settings.
- **No "awake" notification.** The GPT-4o & GPT-4.1 Escape Pod also sends a
  "your companion is awake" notification through PulseTap when its Azure
  fine-tune wakes. This Pod has no fine-tune, so there's nothing to announce.
- PulseTap needs a sign-in, so it lives in the Password + KV Sync version of
  the portal.

## Checks

1. Send a message in a normal chat, then one in a Lab chat.
2. Add a PulseTap from PulseTap's inbox while a Lab chat is open: it lands in
   your most recent normal chat, not the Lab.
3. Send a message in a chat that has a PulseTap in it: the reply comes
   through as usual.
4. On a portal without PulseTap, nothing changes.
