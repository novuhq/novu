# Production & Security

The Bridge Endpoint is a public HTTP route, so Novu Framework includes builtin protections to ensure only Novu Cloud can invoke it.

## HMAC Authentication

Each request from Novu Cloud to your Bridge includes a `Novu-Signature` header containing a timestamp and signatures. The Framework's `serve` wrapper verifies it against `NOVU_SECRET_KEY` before invoking your workflow handler.

### Header format

```
Novu-Signature: t=<unix_ms>,v1=<hex>,v2=<base64url>,q=<param>.<param>
```

- `t=<unix_ms>` — when the request was signed, in milliseconds
- `v1=<hex>` — `HMAC-SHA256(key, t + "." + body)`. Older Novu versions send only `v1`.
- `v2=<base64url>` — HMAC-SHA256 over the timestamp, the HTTP method, the query params Novu set, and the SHA-256 of the raw body bytes
- `q=<names>` — the query params `v2` covers, sorted and joined with `.`

One `v1` and one `v2` per secret key, so a rotation carries both keys. A captured header can't be replayed against another action, workflow, step, method or body: `v2` no longer matches.

### Verification rules

- `v2` present → only `v2` is checked. No fallback to `v1`.
- No `v2` → `v1` is checked, unless `requireSignatureV2` is on.
- One window: a request signed more than 5 minutes before or after the bridge clock is rejected.
- A reserved Novu query param (`action`, `workflowId`, `stepId`, `jobId`, …) present in the URL but missing from `q`, or sent twice, is rejected.

### Raw body

`v2` signs the exact bytes. Next.js App Router, Remix, SvelteKit, Hono, h3, Nuxt and Lambda read them directly. Express and NestJS need the raw body kept on the request:

```typescript
// Express
app.use(express.json({ verify: (req, _res, buf) => { Object.assign(req, { rawBody: buf }); } }));

// NestJS
const app = await NestFactory.create(AppModule, { rawBody: true });
```

Without it (Next.js Pages Router included), the Framework re-serializes the parsed body. That passes unless a middleware changed the body.

### Require v2

While `v1` is accepted, someone holding a captured header can strip `v2` and replay it as `v1`. `NOVU_REQUIRE_SIGNATURE_V2=true` (or `requireSignatureV2: true` on the `Client`) rejects requests without `v2`. Turn it on once every Novu that calls the bridge sends `v2`; older self-hosted Novu is then rejected.

### Removed: `action=code`

The bridge no longer answers `GET ?action=code`.

### When is HMAC enforced?

| `NODE_ENV` | HMAC verification |
| --- | --- |
| `development` | **Disabled** — required for the Studio to reach your local bridge |
| anything else (incl. `production`, `staging`, undefined) | **Enabled** |

You don't write any verification code — `serve()` handles it.

### Override behavior

```typescript
import { Client as NovuFrameworkClient } from "@novu/framework";
import { serve } from "@novu/framework/next";

export const { GET, POST, OPTIONS } = serve({
  client: new NovuFrameworkClient({
    secretKey: process.env.NOVU_SECRET_KEY,
    strictAuthentication: false, // Disables HMAC — DEV ONLY
  }),
  workflows: [/* … */],
});
```

> **Never disable `strictAuthentication` in production.** Without HMAC, anyone who can reach your bridge URL can trigger arbitrary step resolution and exfiltrate subscriber/payload data.

## Network Requirements

- **Public HTTPS** — your bridge must be reachable from the public internet.
- **No IP allowlist published** — Novu Cloud workers autoscale; we don't expose stable IPs.
- **No auth middleware on `/api/novu`** — Novu authenticates with HMAC, not with your app's JWT/session.

If you need to harden the perimeter:

- Place a WAF in front, but **allow** traffic to `/api/novu` (or whatever path you mounted).
- Use rate limiting per HMAC header (each request includes a recent timestamp).
- Log and alert on signature failures — they may indicate a misconfigured bridge URL or a hostile actor.

## Compliance

Novu Cloud workers are:

- **GDPR** compliant
- **SOC 2 Type II** certified
- **ISO 27001** certified

Bridge requests carry only the data necessary to resolve a step: subscriber id (and any subscriber attributes you reference), payload (which you defined the schema for), and step controls. No additional telemetry is exfiltrated.

## Environment Variables

The Framework reads these env vars by default (you can override with the `Client` class):

| Variable | Default | Purpose |
| --- | --- | --- |
| `NOVU_SECRET_KEY` | — | HMAC signing key; verifies request authenticity |
| `NOVU_API_URL` | `https://api.novu.co` | Cloud API URL — set to `https://eu.api.novu.co` for EU |
| `NOVU_REQUIRE_SIGNATURE_V2` | `false` | If `true`, reject requests signed with `v1` only |
| `NODE_ENV` | — | If `development`, HMAC is disabled |

### EU Region Setup

```typescript
import { Client as NovuFrameworkClient } from "@novu/framework";
import { serve } from "@novu/framework/next";

export const { GET, POST, OPTIONS } = serve({
  client: new NovuFrameworkClient({
    secretKey: process.env.NOVU_SECRET_KEY,
  }),
  workflows: [/* … */],
});
```

```bash
NOVU_API_URL=https://eu.api.novu.co
NOVU_SECRET_KEY=<eu_secret_key>
```

## Best Practices

1. **Keep `NOVU_SECRET_KEY` server-only** — never commit it, never expose to the client. Use your platform's secrets manager (Vercel Env Vars, AWS Secrets Manager, GitHub Encrypted Secrets).
2. **Rotate the secret key periodically** — go to `dashboard.novu.co/api-keys`, create a new key, deploy it, then revoke the old one.
3. **Use separate keys per environment** — Dev and Prod must have different `NOVU_SECRET_KEY` values.
4. **Audit logs** — log every Bridge request server-side with subscriber id and workflow id so you can trace any anomaly.
5. **Set request timeout** — keep your `step.custom` operations under 30s. Longer operations should be enqueued (BullMQ, SQS) and resolved in a separate workflow.
6. **Don't return secrets in step output** — anything in `subject`/`body`/`data` is delivered to the user.
7. **Use HMAC for the Inbox too** — see [`inbox-integration` HMAC section](../../inbox-integration/SKILL.md#hmac-authentication).

## HMAC for the Inbox vs HMAC for the Bridge

These are separate but related:

| | Bridge HMAC | Inbox HMAC |
| --- | --- | --- |
| Direction | Cloud → Bridge | Inbox SDK → Cloud |
| Purpose | Authenticate Novu's call to your server | Authenticate the subscriber's session |
| Header / Param | `Novu-Signature` (auto by `serve`) | `subscriberHash` prop on `<Inbox>` |
| Computed how | Cloud signs with `NOVU_SECRET_KEY` | You compute `HMAC-SHA256(secretKey, subscriberId)` server-side |

Both use the same `NOVU_SECRET_KEY`. See [`inbox-integration` references](../../inbox-integration/references/security.md) for the Inbox HMAC details.

## Vercel Preview URLs

Vercel free-tier preview deployments are protected by default. Two ways to make the bridge reachable:

### 1. Bypass token (for sync only)

Enable [Protection Bypass for Automation](https://vercel.com/docs/security/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation):

```bash
npx novu@latest sync \
  --bridge-url "https://my-app-preview.vercel.app/api/novu?x-vercel-protection-bypass=$BYPASS" \
  --secret-key $NOVU_SECRET_KEY
```

### 2. Disable protection on the preview branch (for runtime triggers)

Vercel Pro/Enterprise lets you disable Deployment Protection on a per-branch basis. Useful if you trigger workflows during preview integration tests.
