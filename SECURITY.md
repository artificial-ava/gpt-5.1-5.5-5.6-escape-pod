# Security policy

Don't post keys, passwords, prompts, chats or addresses (a Worker URL, a
tunnel address) in a public issue.

## What the Pod protects

- **Keys stay on the server.** The OpenAI, Azure and local model keys are
  read from Netlify's settings by the Pod's functions only. The page never sees them, and no answer from the Pod
  contains one.
- **The Password + KV Sync version:** every Pod function the page calls
  checks the portal's own sign-in, the same way the portal's functions do. Switching engines,
  the Lab's engine choice, checking and
  warming up the local model, and reading the Pod's saved state all need it.
- **The basic version** has no sign-in, like the basic portal itself: anyone
  who knows the site's address can use its chat functions. Engine switching
  in Settings is not available there.
- **The saved state** (the chosen engine) lives in the
  portal's existing Cloudflare KV namespace, behind the Worker's existing
  sync-token check, and is reached only from the Pod's functions.

## What you set up

- **The Azure key:** keep it only in Netlify. If it might have leaked,
  regenerate it in Foundry (the deployment's page shows the keys) and update
  Netlify.
- **The local model:** keep the model server listening on `127.0.0.1` only,
  and let a proxy that checks a long random key (Caddy in
  `docs/local-model.md`) be the only way in. The tunnel's address is public;
  the key is what keeps it yours.

## Where messages go

Messages go only to the engine chosen: OpenAI, your Azure resource, or
your own computer through your tunnel. With MemFrags
connected, matched fragments go to that engine too. The Pod adds no
analytics, cookies or tracking, and its logs record errors, never
messages.

## Reporting a problem

Use GitHub's private vulnerability reporting for this repository when it's
available. Otherwise, open an issue with only a made-up example and ask for
a private contact.
