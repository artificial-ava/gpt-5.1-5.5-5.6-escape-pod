# Flex processing

Flex is OpenAI's half-price way to run GPT-5.6 Sol: replies can be slower,
and Flex is sometimes too busy to answer at all. Microsoft offers it on Azure
too, as a preview. It's always off unless you choose it, and a message is
never quietly sent at full price instead.

There's one choice: tick Ellivien's **Use Flex processing** (in Display &
context; her current portal shows it only for `gpt-5.6-sol`). It applies to
whichever engine answers, in main chats and in the Lab, and is saved on each
device, as hers always is.

- **OpenAI:** every reply, All at once and As it's written.
- **Azure:** your deployment must be **GPT-5.6 Sol on Global Standard**, and
  `AZURE_OPENAI_FLEX=on` must be set in Netlify. Without that setting, a
  Flex message to Azure is refused with a sentence saying why, never sent at
  full price: untick the box, or add the setting. See
  [the Azure guide](azure.md#optional-flex-processing-half-price).
- **The local model** ignores it.

**When Flex is busy,** nothing is charged, and nothing retries by itself.
Ellivien's box asks what to do: **Retry Flex** (after the wait OpenAI or
Azure suggests), **Use Standard once at full price** (for that one message;
the next one is Flex again), or **Cancel**. You're offered up to three
retries.

**To see that a reply was really Flex,** use the Lab (or turn on speed test
mode): each reply's speed line names the tier OpenAI or Azure says answered
it, for example "⏱ First word 3.1 s · done 9.4 s · Azure · Flex", or
"Standard" when Flex wasn't used. The speed test export shows it too.

**Worth knowing:**

- **Replies still stop at Netlify's 60-second limit,** and Flex is slower,
  so long replies are more likely to run out of time. If a Flex reply stops
  without finishing, the Pod says you may still be charged for it: check your
  usage before sending it again.
- **If Flex can't be used** (a model without it, a deployment that isn't
  Global Standard, or `AZURE_OPENAI_FLEX` taken away), the message is refused
  with a sentence saying why, and nothing is charged. Turn Flex off to use
  Standard.
- **OpenAI is winding Flex down,** and Azure's is a preview. Check
  [OpenAI's Flex guide](https://developers.openai.com/api/docs/guides/flex-processing/)
  and [Microsoft's](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/flex-processing)
  before relying on it. (Checked 28 December 2026.)
