# Novu dashboard journeys

Run the browser suite from this directory, independently of the dashboard build and API tests.
Use Node from the repository's `.nvmrc`. This package has its own lockfile because the runner
uses AI SDK 7 while the dashboard uses AI SDK 6.

```sh
npm ci --ignore-scripts
npx e2e-web install chromium
npm run typecheck
npx e2e list --tag pr-smoke
npx e2e doctor --check-model
```

## Local Community Edition

Use a local Docker engine with Compose 2.24.4+ and export `AI_GATEWAY_API_KEY` in your shell.
The browser and Novu services run locally, but the agent sends UI observations to the configured
AI Gateway model. The local config does not load `.env.local` or require a Box account.

```sh
npm run local:up
npm run test:local
npx e2e report --output .e2e/community
npm run local:down
```

`local:up` uses the release images from `docker/community/docker-compose.yml`, not your
working tree build. It starts the dashboard at `http://127.0.0.1:14400`, API on `14300`,
WebSocket server on `14302`, and Mailpit at `http://127.0.0.1:18025`. It seeds the dashboard
user, a subscriber, SMTP and an email + in-app variant of the All channels workflow.
`local:down` keeps MongoDB data. Keep the generated, ignored `.env.community` with the
volume: it contains the login and encryption keys. Mailpit messages are ephemeral.

The `community` tag selects seven migrated journeys: API keys, preferences, topics,
in-app + email, email smoke, timing steps and publishing. Production in the publishing
test is the second environment **inside the local organization**. This does not exercise
the Box bridge, SMS/push/chat sinks, Slack, AI agents in Novu, cloud signup or enterprise SSO.
For just the API key journey, use `npm run test:local -- --grep 'trigger with an API key'`.

## Novu Box

Listing Box tests needs no credentials. For a first run, export `AI_GATEWAY_API_KEY` and set
`E2E_USER_BOX_USERNAME` and `E2E_USER_BOX_PASSWORD` for the seeded dashboard user.
`E2E_MODEL` optionally overrides the AI Gateway model. Use a trusted, awake box with the
bridge synced, Mailpit running and the Development environment selected.

```sh
NOVU_BOX_URL=https://your-box.box.novu-staging.co npm test -- --tag pr-smoke --no-cache
```

The runner automatically selects the sign-in setup for the requested tests. The five smoke
journeys cover delivery, digest, API keys, email editing and web chat. To debug just one,
run `npm test -- tests/box/delivery.e2e.ts --grep 'digest' --workers 1 --no-cache`.
Run `npx e2e report` to inspect local results. Keep `.e2e` private: sessions, mail,
screenshots and test reports may contain customer or account data.

## Choosing a suite

`NOVU_E2E_PROJECT` isolates discovery and the browser origin. Without it only Box tests
are collected. Without a tag **all** tests in the selected project are selected, including
Slack for Box. Prefer a tag for routine runs. Tags overlap; `full` is the original group,
not a superset of `pr-smoke`.

| Project | Tag | What runs |
| --- | --- | --- |
| `box` | `pr-smoke` | 5 dashboard journeys + sign-in |
| `box` | `full` | 15 dashboard journeys + sign-in |
| `box` | `full-slack` | 3 serial journeys + Slack sign-in; posts in `#novu-box` |
| `box` | `full-account` | Signup and deletion, disabled in the source and here |
| `cloud` | `core-regression` | Fresh signup setup, two workflow tests and organization deletion confirmation, serial |
| `cloud` | `onboarding` | Fresh signup, demo inbox and account deletion |
| `cloud` | `production-regressions` | Public dashboard smoke |
| `cloud` | `--grep 'existing staging user'` instead of a tag | Existing-user login |
| `ee` | No tag | Trigger Onboarding Demo Workflow in enterprise staging |

**Cloud targets production.** Only use approved test accounts and a dedicated inbound
test domain. `NOVU_E2E_PROJECT=cloud npx e2e list` previews selection without opening a
browser. Core Regression stops at the populated confirmation form, as in the export;
it does not confirm organization deletion. Plan cleanup of the temporary core account.
Box tests write workflows and subscribers, publish within the box and may invoke paid agents.

## Credentials and inbox

For each login set `E2E_USER_<NAME>_USERNAME` and `E2E_USER_<NAME>_PASSWORD` in the
process environment. Use a secret manager, not committed defaults or command arguments.

| Name | TesterArmy credential | Additional input |
| --- | --- | --- |
| `BOX` | Box Dashboard | Seed user; also needed for managed Claude on Slack |
| `SLACK` | Box Slack | `E2E_SLACK_CHANNEL_URL` (Slack web client channel URL), `E2E_SLACK_TOTP_SECRET` (base32) if prompted |
| `PRODUCTION` | Production US User | Existing-user login |
| `REGRESSION` | Production User TA | Forward the OTP email to the test inbox |
| `ADMIN` | Admin | `E2E_EE_ORGANIZATION` must name the staging organization |

TesterArmy temporary inboxes are not transferred. Set `E2E_INBOX_DOMAIN` to a catch-all
domain you control for the two Cloud signup journeys. Route inbound mail to a dedicated
Mailpit instance. Set `E2E_INBOX_URL` to its HTTPS base URL (before `/api/v1`) and, if
needed, `E2E_INBOX_AUTH` to the full Authorization header value. The reader checks the
exact recipient and run start time for a new six-digit code. The disabled Box signup
would also need forwarding for `signup+…@qa.box.novu-staging.co`. This inbound mailbox
is separate from the box's built-in `/mail` sink used for delivery assertions.

## CI and cutover

The **Dashboard e2e** manual workflow runs only the trusted default branch. Configure the
`dashboard-e2e` GitHub environment with required reviewers, `AI_GATEWAY_API_KEY` and
`BOX_SEED_PASSWORD`. Review the deployed box's code before approval. Select its name
and `pr-smoke` or `full`; the job neither provisions nor updates boxes. The workflow
reports counts only. Keep sessions, traces, inbox contents and screenshots private.

Keep the existing TesterArmy checks running until the corresponding journeys pass against
the same deployment. See [migration status](MIGRATION.md) for source IDs and verification.
