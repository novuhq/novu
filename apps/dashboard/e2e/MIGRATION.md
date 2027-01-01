# TesterArmy migration

Source: Novu export, December 13, 2026. All 31 saved tests are accounted for.
The original checks remain enabled in TesterArmy. Do not retire a group until its
matching e2e selection passes against the same deployment, including a run without replay.

Seven shared journeys have been exercised against local Novu Community Edition with
Mailpit. This verifies neither the hosted Box bridge nor Cloud, Slack or Enterprise.
The Box account lifecycle stays skipped as in the export. Keep the hosted groups in
TesterArmy until they pass on their intended targets. See [setup and group selection](README.md).

In the tables, the number is the source assertion count, not the number of e2e matchers.
Setup rows save a session for their group. The Cloud signup that also belongs to Core
Regression runs once as its setup, not twice. Delivery checks use the triggering transaction
or the exact run token rather than selecting the newest matching test data.

## Novu Box

| Saved test | TesterArmy ID | Assertions | e2e file |
| --- | --- | ---: | --- |
| Setup: Slack sign-in | `1b9e9d9d-dacf-4ea4-b4b4-a7316d87793a` | 1 | [auth.setup.e2e.ts](tests/box/auth.setup.e2e.ts) |
| Setup: sign in | `06435865-4f4d-4fad-b632-c4913b16ee12` | 1 | [auth.setup.e2e.ts](tests/box/auth.setup.e2e.ts) |
| Delivery: every channel | `a916ebb5-ea6d-4372-b3a4-c18717e76ec0` | 2 | [delivery.e2e.ts](tests/box/delivery.e2e.ts) |
| Editor: In-App and Email, sent | `5ddb0da7-c76b-4b7e-9a41-ebee3c0f98b8` | 3 | [editor.e2e.ts](tests/box/editor.e2e.ts) |
| Delivery: delay and custom step | `7c520558-47ac-46ed-b0fb-4be7130235b4` | 2 | [delivery.e2e.ts](tests/box/delivery.e2e.ts) |
| Delivery: digest merges 3 triggers | `423e8942-af1a-433e-8126-d9428788097c` | 1 | [delivery.e2e.ts](tests/box/delivery.e2e.ts) |
| Subscribers: preferences | `6e361194-4edb-4c04-96ed-828b36d855de` | 1 | [subscribers.e2e.ts](tests/box/subscribers.e2e.ts) |
| Subscribers: topics | `c6859893-c278-40d5-8881-87d4b66fd831` | 2 | [subscribers.e2e.ts](tests/box/subscribers.e2e.ts) |
| Account: sign up, onboard, delete | `3393c4b4-f46f-41ed-a3de-930f50da6601` | 5 | [account.e2e.ts](tests/box/account.e2e.ts) |
| Delivery: throttle | `c5e6193a-9c85-4620-a5f1-499a0ac9b40a` | 1 | [delivery.e2e.ts](tests/box/delivery.e2e.ts) |
| API: trigger with an API key | `d690b383-aa71-472e-908d-d93a8cd9b4d0` | 2 | [api.e2e.ts](tests/box/api.e2e.ts) |
| Editor: SMS, Push and Chat, sent | `508c1607-c3b0-4b3a-aa7b-93bd1fc2e4e1` | 3 | [editor.e2e.ts](tests/box/editor.e2e.ts) |
| Editor: delay, digest and throttle steps | `df98f81e-9fdb-4b43-9f2c-a6f4046baeac` | 1 | [editor.e2e.ts](tests/box/editor.e2e.ts) |
| Editor: publish to Production | `8f51d1b0-b906-4e95-b093-88c0e78a8255` | 3 | [editor.e2e.ts](tests/box/editor.e2e.ts) |
| Agents · web chat: custom-code conversation | `87a295ca-2afe-40af-815a-7690cabeb383` | 8 | [web-chat.e2e.ts](tests/box/web-chat.e2e.ts) |
| Agents · web chat: AI SDK | `f4e85494-dcf8-4858-9717-a9e2cb3cb91a` | 2 | [web-chat.e2e.ts](tests/box/web-chat.e2e.ts) |
| Agents · web chat: managed Claude | `a163f6ac-e764-4e8d-8b90-86b08dd55a93` | 6 | [web-chat.e2e.ts](tests/box/web-chat.e2e.ts) |
| Agents · Slack: custom-code cards and approvals | `db6d2dc5-6539-480a-b634-13ceec994b68` | 10 | [slack.e2e.ts](tests/box/slack.e2e.ts) |
| Agents · Slack: channel features | `58d7c5dc-1e13-4043-8bdd-aa15cf050320` | 12 | [slack.e2e.ts](tests/box/slack.e2e.ts) |
| Editor: an email workflow, sent | `2339cf87-a79e-40b6-8519-5f57bcba196f` | 2 | [editor.e2e.ts](tests/box/editor.e2e.ts) |
| Agents · web chat: basics | `20adc70e-b1aa-4057-bd99-f3fadc7cfce8` | 4 | [web-chat.e2e.ts](tests/box/web-chat.e2e.ts) |
| Agents · web chat: custom-code approvals | `d672099d-3cbb-4683-a428-1699461feac5` | 6 | [web-chat.e2e.ts](tests/box/web-chat.e2e.ts) |
| Agents · Slack: managed Claude | `18b3cbcc-835e-441f-9a7a-94f1390fe0c7` | 5 | [slack.e2e.ts](tests/box/slack.e2e.ts) |

## Novu Cloud Production

| Saved test | TesterArmy ID | Assertions | e2e file |
| --- | --- | ---: | --- |
| Workflow — create in-app, trigger, verify activity, cleanup | `a33adcab-386c-40f5-b198-eb096d61a444` | 2 | [core.e2e.ts](tests/cloud/core.e2e.ts) |
| Workflow — add email, push, and chat steps | `59bacb82-d9b2-4303-8fad-70ade6b13569` | 2 | [core.e2e.ts](tests/cloud/core.e2e.ts) |
| Signup and onboarding — fresh account | `b5fccd47-3790-4c5a-915a-3676b1b56d79` | 1 | [accounts.e2e.ts](tests/cloud/accounts.e2e.ts) |
| Sign up with email and skip onboarding | `9936e2ee-e18a-4fef-a40b-f6f44ece1c0b` | 2 | [core.e2e.ts](tests/cloud/core.e2e.ts) |
| Delete Organization from Settings | `dfdc02d1-e779-4181-af74-8415d1253cea` | 2 | [core.e2e.ts](tests/cloud/core.e2e.ts) |
| Login as existing staging user | `bf63cc59-e413-4399-8f93-8ded367b512e` | 1 | [accounts.e2e.ts](tests/cloud/accounts.e2e.ts) |
| Public Dashboard Smoke Test | `d4d17c3f-4885-4d2a-b59f-21830050eb7a` | 2 | [accounts.e2e.ts](tests/cloud/accounts.e2e.ts) |

## Novu EE

| Saved test | TesterArmy ID | Assertions | e2e file |
| --- | --- | ---: | --- |
| Log in, select organization, and trigger Onboarding Demo Workflow | `bdd6a250-760a-4d7d-9fac-da0f8a245cea` | 2 | [onboarding.e2e.ts](tests/ee/onboarding.e2e.ts) |
