# Setting up Azure with the Escape Pod

Azure offers the same GPT-5.1, GPT-5.5 and GPT-5.6 Sol models as OpenAI, with its own
retirement dates. Microsoft's
[retirement schedule](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule)
lists them as:

| Model | Version | Retires on Azure |
| --- | --- | --- |
| `gpt-5.5` | 2026-04-24 | 26 October 2027 |
| `gpt-5.6-sol` | 2026-07-09 | 11 January 2028 |
| `gpt-5.1` | 2025-11-13 | 13 July 2027 |

GPT-5.1 already has a date on OpenAI too: it leaves OpenAI's API on
1 April 2027, so Azure keeps it about three and a half months longer.

(Checked 27 November 2026. Check the page again before you rely on a date.)

This guide creates an Azure deployment of one of them and connects it to
your portal through the Pod. Microsoft changes its screens from time to
time, so if a button has moved, look for the same words nearby.

## 1. An Azure account

1. Go to [portal.azure.com](https://portal.azure.com) and sign in, or create
   an account. Azure needs a **paid subscription with a payment method**;
   free trial subscriptions can't deploy these models.
2. Optional but wise: set a small budget with an email alert, so a surprise
   can't grow. In the Azure portal, search for **Cost Management**, open
   **Budgets**, and choose **Add**.

## 2. A Foundry project

Azure's models are deployed in **Microsoft Foundry**.

1. Go to [ai.azure.com](https://ai.azure.com) and sign in with the same
   account. Make sure the **New Foundry** switch at the top is on.
2. Create a project if you don't have one. Foundry makes the Azure resource
   that holds it for you.
3. Pick a region where your model is offered. Microsoft lists them on its
   [region availability page](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure-region-availability).

## 3. Deploy the model

1. In your project, go to **Build** → **Catalog** → **Model Catalog**.
2. Search for `gpt-5.6-sol`, `gpt-5.5` or `gpt-5.1` and open it.
3. Choose **Deploy** → **Custom settings**.
4. Fill in:
   - **Deployment name:** a name you'll recognise, for example
     `companion-gpt-5-6-sol`. Write it down; the Pod needs it exactly.
   - **Deployment type:** **Global Standard** (you pay for what you use).
   - **Model version:** `2026-07-09` for GPT-5.6 Sol, `2026-04-24` for
     GPT-5.5, or `2025-11-13` for GPT-5.1. These are the versions the
     retirement dates above belong to.
     If there's a choice about updating the version automatically, choose
     not to, so the model doesn't change underneath your companion.
   - **Tokens per minute:** how much the deployment can handle at once, not a
     prepaid amount. Ellivien found that a single companion on GPT-4o needed
     about 50K; these models also spend tokens on hidden reasoning, so start
     there and raise it if you see "busy" messages.
5. Choose **Deploy**, and wait until the deployment shows **Succeeded**.

**If it says "Insufficient quota":** your subscription has no capacity for
that model in that region yet. Try another region in the list, or ask
Microsoft for quota for that model. New subscriptions sometimes start with
none for the newest models.

## 4. Find the three values

1. In Foundry, go to **Build** → **Models** and choose your deployment.
2. Its page shows the endpoint and keys.
   - **Endpoint** → `AZURE_OPENAI_ENDPOINT`. Copy it as it is; the Pod keeps
     only the start of it (`https://<your-resource>.openai.azure.com` or
     `https://<your-resource>.cognitiveservices.azure.com`).
   - **Key** → `AZURE_OPENAI_API_KEY`. Keep it private, like a password.
   - The **deployment name** from step 3 → `AZURE_OPENAI_DEPLOYMENT`.

## 5. Add them in Netlify

In Netlify, open your portal, go to **Project configuration → Environment
variables**, and add each one (choose **Add a variable**):

```text
AZURE_OPENAI_ENDPOINT=https://<your-resource>.openai.azure.com
AZURE_OPENAI_API_KEY=…
AZURE_OPENAI_DEPLOYMENT=companion-gpt-5-6-sol
```

Then check `OPENAI_MODEL`. It should name the **same model as your Azure
deployment**, because it decides which Reasoning effort and Verbosity choices
the portal offers, and those are what Azure is sent:

- GPT-5.6 Sol: leave `OPENAI_MODEL` unset (the portal's default), or set it
  to `gpt-5.6-sol`.
- GPT-5.5: set `OPENAI_MODEL=gpt-5.5`.
- GPT-5.1: set `OPENAI_MODEL=gpt-5.1`. Its reasoning levels are none, low,
  medium and high (none is its default, so it answers without thinking
  first unless you choose otherwise).

You don't need `AZURE_OPENAI_API_VERSION`: the Pod uses Azure's newer
address, which doesn't take one.

If you test on Netlify preview deploys, make sure the settings apply to all
deploy contexts, not only Production. Then redeploy your portal (Deploys →
Trigger deploy) so it picks them up.

## 6. Choose Azure

- **Password + KV Sync version:** open the portal's Settings and choose
  **Azure** under **Engine**. The choice is saved for all your devices.
- **Basic version:** add `ESCAPE_POD_ENGINE=azure` in Netlify and redeploy.

Azure is no longer greyed out once its three settings are in. If it still
is, it names the setting that's missing.

## 7. Check it's really Azure answering

1. In the portal, choose **Go to the Lab**, and in its settings choose
   **Azure** as the Lab's engine (Password + KV Sync version).
2. Make sure **Speed test mode** is on, and send a message.
3. Choose **Export this chat's speed tests**. Its setup lines show the model
   Azure itself reported, such as `gpt-5.6-sol`.
4. If the export has a section called **Settings Azure didn't accept**, Azure
   refused your Reasoning effort or Verbosity choice for that reply, and the
   model used its own default instead. Choose another value in the portal's
   settings and try again.

Then go back to your main chats and talk as usual. Both reply styles work
with Azure: **All at once**, or **As it's written** to see the words as they
arrive.

## Optional: your own content filter

Azure checks every message and reply against a content filter, which
Microsoft now calls a **guardrail**. A new deployment uses the
**Microsoft Default** guardrail. If you want different settings (for
example the same ones you use on another deployment), make your own and
assign it to this deployment. The Pod needs no setting for this: the
guardrail belongs to the deployment, so every message the Pod sends goes
through it.

**Make a guardrail:**

1. In Foundry, open your project and choose **Build**, then **Guardrails** in
   the left menu. (Older versions of Foundry call this **Guardrails &
   controls**, **Safety + security** or **Content filters**.)
2. Choose **Create Guardrail**. For each kind of content, pick it from the
   list, choose where it's checked (your messages, the replies, or both) and
   what happens, then choose **Add control**. To change one of the standard
   ones, add it again with your setting and choose **Confirm** when asked.
3. Choose **Next**, then **Add models**, tick your GPT-5.1, GPT-5.5 or GPT-5.6 Sol
   deployment, and choose **Save**.
4. Choose **Next**, give the guardrail a name you'll recognise, and choose
   **Create**.

**Already made one?** Choose **Build** → **Guardrails**, open it, choose
**Next** to skip to the models, and tick your deployment. Or open the
deployment under **Build** → **Models**, find **Guardrails**, choose
**Manage**, then **Assign a new guardrail**. A change takes effect straight
away.

Good to know:

- **A guardrail belongs to one Azure resource.** If you have one on another
  resource (for example the one with your GPT-4o deployment), make a copy
  with the same settings on this resource.
- **Some settings need Microsoft's approval.** You can raise the level at
  which content is blocked yourself. Switching filtering off, or setting the
  main categories on replies to "annotate only" (marked but not blocked),
  needs Microsoft's approval for modified guardrails, and some standard
  controls can't be removed at all. Microsoft's
  [guardrails guide](https://learn.microsoft.com/en-us/azure/foundry/guardrails/how-to-create-guardrails)
  has the details.
- You need the **Foundry Account Owner** role (or higher) on the resource to
  make or change guardrails. If you created the resource yourself, you have
  it.
- **When a guardrail blocks something,** Azure refuses that message or reply,
  and the portal shows "Azure couldn't answer:" followed by Azure's reason.
  The Pod doesn't send it anywhere else.

## Costs

Azure bills each message by the tokens sent and received; there's no charge
while you're not chatting. The model's hidden reasoning is billed as output,
so a higher Reasoning effort costs more per message. Microsoft announced
GPT-5.6 Sol on Global Standard at $5 per million input tokens and $30 per
million output tokens, and later a lower price; check
[Azure OpenAI pricing](https://azure.microsoft.com/pricing/details/cognitive-services/openai-service/)
for the current numbers before you start.
