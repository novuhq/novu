# @novu/socket-worker

Cloudflare Worker + Durable Object for Novu Cloud WebSockets (PartySocket).

## Local development

This package is part of the pnpm workspace (see `pnpm-workspace.yaml`).

Install dependencies from the repo root:

```bash
pnpm install
```

Run from the repo root:

```bash
pnpm dev:socket-worker
```

Or run directly from this folder:

```bash
pnpm run dev
```

`pnpm run dev` runs `wrangler dev --env local` on **`http://127.0.0.1:8787`**.

Local `thalamus-observer` uses **8788** so both workers can run at once; keep socket on 8787.

First-time setup in this folder:

```bash
cp .dev.vars.example .dev.vars
# Fill JWT_SECRET and INTERNAL_API_KEY from apps/api/src/.env
# (INTERNAL_API_KEY must match INTERNAL_SERVICES_API_KEY)
```

`.dev.vars` is gitignored. The `local` wrangler env sets `API_URL` to `http://127.0.0.1:3000`.

### Sessions

The worker takes the Inbox session from the URL as `?token=<jwt>`, which every SDK released so far sends, or from the
WebSocket subprotocol `novu.session.<jwt>` offered after `novu.v1`, which keeps it out of URLs. For the subprotocol, the
worker answers with `Sec-WebSocket-Protocol: novu.v1`.

- **Hash sessions** (HMAC or keyless Inbox) are HS256, verified with `JWT_SECRET`.
- **Token sessions** (started with a subscriber token) are signed by the API's token keyring (ES256 by default) and
  verified with the public keys at `API_URL/.well-known/jwks.json`. The worker caches them per isolate and fetches
  again for an unknown `kid` at most every 30 seconds, and once they are 5 minutes old. If no fetch has succeeded
  for an hour, it refuses token sessions until one does, so a removed key can't stay trusted through an API outage.
  Hash sessions don't depend on the JWKS. It needs no private keys.

The token's `alg` picks the verifier; its `kid` only picks a key. An HS256 session that claims `authMethod: token` is
refused: only the keyring signs token sessions.

A key rotation (`NOVU_TOKEN_SIGNING_KEYS` `A,B` → `B,A` → `B`) needs no worker change, but keep `A,B` rolled out
at least 10 minutes before `B,A`: the worker learns `B` from the JWKS, which it caches up to 5 minutes and refetches
at most every 30 seconds.

Without `NOVU_TOKEN_SIGNING_KEYS` the API derives its signing key from `JWT_SECRET`, so a `JWT_SECRET` holder can
sign token sessions.

Run the worker test (it starts the worker in process with a fake API; no `wrangler dev` needed):

```bash
pnpm test
```

It writes what each connection saw to `$TMPDIR/socket-worker-subscriber-tokens.log`.

### Wire API / worker / playground

In `apps/api/src/.env` and `apps/worker/src/.env`:

```env
SOCKET_WORKER_URL=http://127.0.0.1:8787
```

Keep `NOVU_ENTERPRISE=true` and the same `INTERNAL_SERVICES_API_KEY` as `.dev.vars` `INTERNAL_API_KEY`. Locally, Cloudflare sockets are the realtime path.

Playground (`playground/web-chat`):

```env
NEXT_PUBLIC_NOVU_SOCKET_URL=http://127.0.0.1:8787
NEXT_PUBLIC_NOVU_SOCKET_TYPE=cloud
```
