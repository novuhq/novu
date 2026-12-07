## v2.15.0 (2026-12-07)

### 🚀 Features

- **api-service,dashboard:** replace and verify integration credentials together fixes NV-9734 ([#13629](https://github.com/novuhq/novu/pull/13629))
- **api-service,dashboard,framework,shared:** forward unhandled platform events and proxy platform API calls fixes NV-9757 ([#13605](https://github.com/novuhq/novu/pull/13605))
- **dashboard:** hide HMAC switches while subscriber tokens are required fixes NV-9436 ([#13593](https://github.com/novuhq/novu/pull/13593))
- **dashboard,api-service:** test send after connecting a provider in the integration store fixes NV-9721 ([#13591](https://github.com/novuhq/novu/pull/13591))
- **dashboard:** guided Mandrill setup in the integration store fixes NV-9717 ([#13589](https://github.com/novuhq/novu/pull/13589))
- **dashboard:** guided Outlook 365 setup in the integration store fixes NV-9715 ([#13588](https://github.com/novuhq/novu/pull/13588))
- **dashboard,api-service:** Web Chat tester and Novu Connect sign in with subscriber tokens fixes NV-9439 ([#13578](https://github.com/novuhq/novu/pull/13578))
- **dashboard:** guided SNS setup in the integration store fixes NV-9714 ([#13587](https://github.com/novuhq/novu/pull/13587))
- **dashboard:** guided SMS Webhook setup in the integration store fixes NV-9710 ([#13577](https://github.com/novuhq/novu/pull/13577))
- **dashboard:** guided OneSignal setup in the integration store fixes NV-9706 ([#13574](https://github.com/novuhq/novu/pull/13574))
- **dashboard:** guided Email Webhook setup in the integration store fixes NV-9703 ([#13572](https://github.com/novuhq/novu/pull/13572))
- **dashboard,mcp-server:** Copilot creates and updates subscribers, changes their preferences and asks for credentials in a masked card fixes NV-9682 ([#13561](https://github.com/novuhq/novu/pull/13561))
- **dashboard:** guided Push Webhook setup in the integration store fixes NV-9695 ([#13571](https://github.com/novuhq/novu/pull/13571))
- **dashboard,api-service,providers:** guided Brevo setup in the integration store fixes NV-9690 ([#13566](https://github.com/novuhq/novu/pull/13566))
- **dashboard:** sign the Test Inbox and Inbox preview in with subscriber tokens fixes NV-9438 ([#13532](https://github.com/novuhq/novu/pull/13532))
- **dashboard,api-service,providers:** guided Postmark setup in the integration store ([#13553](https://github.com/novuhq/novu/pull/13553))
- **dashboard:** edit an agent's access rule fixes NV-9431 ([#13523](https://github.com/novuhq/novu/pull/13523))
- **dashboard:** make Copilot answers actionable: linked entities, next-step and Fix buttons, Ask Copilot on rows fixes NV-9642 ([#13513](https://github.com/novuhq/novu/pull/13513))
- **dashboard,shared:** match the Copilot review flow to the design and apply changes on a new message fixes NV-9643 ([#13512](https://github.com/novuhq/novu/pull/13512))
- **dashboard,api-service:** integration store v2 polish fixes NV-9675 ([#13546](https://github.com/novuhq/novu/pull/13546))
- **dashboard:** Copilot access, RBAC and plan limits fixes NV-9646 ([#13514](https://github.com/novuhq/novu/pull/13514))
- **dashboard:** Copilot follow-ups, answer actions and result cards fixes NV-9645 ([#13516](https://github.com/novuhq/novu/pull/13516))
- **dashboard:** move workflows off the legacy Copilot once pending changes are resolved fixes NV-9647 ([#13507](https://github.com/novuhq/novu/pull/13507))
- **dashboard:** open the Copilot on the workflows list and read-only in the editor fixes NV-9609 ([#13493](https://github.com/novuhq/novu/pull/13493))
- **dashboard,api-service:** guided Mailgun setup in the integration store fixes NV-9673 ([#13541](https://github.com/novuhq/novu/pull/13541))
- **api-service,dashboard:** send a welcome message on Slack app home open fixes NV-9670 ([#13538](https://github.com/novuhq/novu/pull/13538))
- **dashboard:** resize, minimize and expand the floating Copilot like Linear fixes NV-9644 ([#13517](https://github.com/novuhq/novu/pull/13517))
- **dashboard,mcp-server:** open the Copilot on the agents pages fixes NV-9602 ([#13488](https://github.com/novuhq/novu/pull/13488))
- **dashboard:** guided Expo Push setup in the integration store fixes NV-9672 ([#13540](https://github.com/novuhq/novu/pull/13540))
- **dashboard:** guided Custom SMTP setup in the integration store fixes NV-9671 ([#13539](https://github.com/novuhq/novu/pull/13539))
- **dashboard:** ask for approval before the Copilot changes an integration fixes NV-9637 ([#13505](https://github.com/novuhq/novu/pull/13505))
- **api-service,dashboard,js,react:** name Copilot chats and rename them when the topic changes fixes NV-9655 ([#13515](https://github.com/novuhq/novu/pull/13515))
- **dashboard,api-service,providers:** redesigned integration store fixes NV-9486 ([#13510](https://github.com/novuhq/novu/pull/13510))
- **api-service,dashboard:** show subscriber session readiness and review lists for signed tokens fixes NV-9437 ([#13479](https://github.com/novuhq/novu/pull/13479))
- **dashboard:** add chat history to the Copilot fixes NV-9624 ([#13518](https://github.com/novuhq/novu/pull/13518))
- **api-service,dashboard,dal,shared:** add the require signed subscriber tokens environment setting fixes NV-9435 ([#13478](https://github.com/novuhq/novu/pull/13478))
- **root:** open the Copilot on the Usage page with a usage tool fixes NV-9603 ([#13486](https://github.com/novuhq/novu/pull/13486))
- **api-service,worker,providers,dashboard,docs:** send trigger files with Slack and Teams chat steps fixes NV-9571 ([#13485](https://github.com/novuhq/novu/pull/13485))
- **root:** force feature flags on in one Novu Box from the PR description ([#13468](https://github.com/novuhq/novu/pull/13468))
- **dashboard:** open the Copilot on the Subscribers page fixes NV-9541 ([#13454](https://github.com/novuhq/novu/pull/13454))
- **api-service,dashboard:** Copilot on the Integrations page fixes NV-9540 ([#13408](https://github.com/novuhq/novu/pull/13408))
- **dashboard,api-service,shared:** open the Copilot on the Activity page fixes NV-9538 ([#13406](https://github.com/novuhq/novu/pull/13406))
- **api-service,dashboard:** add an API key revocation policy fixes NV-9508 ([#13377](https://github.com/novuhq/novu/pull/13377))
- **api-service,dashboard:** block enabling workflows over the active workflow limit (NV-9495) ([#13364](https://github.com/novuhq/novu/pull/13364))
- **api-service,dashboard,dal,framework,shared:** agent access rules on every inbound event fixes NV-9430 ([#13341](https://github.com/novuhq/novu/pull/13341))
- **api-service,dashboard,dal,shared:** read v2 workflow runs from notifications and step_runs_v2 fixes NV-9343 ([#13210](https://github.com/novuhq/novu/pull/13210))
- **dashboard:** support some, all and none conditions over arrays of objects fixes NV-9357 ([#13317](https://github.com/novuhq/novu/pull/13317))
- **api-service,dashboard,shared:** cap free organizations at 5 workflows per environment fixes NV-9385 ([#13242](https://github.com/novuhq/novu/pull/13242))
- **dashboard,notifications,docs,root:** hard-stop trial organizations at their included workflow runs fixes NV-9165 ([#13041](https://github.com/novuhq/novu/pull/13041))
- **dashboard:** run the workflow editor Copilot on the agent web-chat channel fixes NV-9137 ([#13010](https://github.com/novuhq/novu/pull/13010))
- **api-service,dashboard:** show a publish diff before promoting to Production fixes NV-9366 ([#13234](https://github.com/novuhq/novu/pull/13234))
- **providers,dashboard,shared,docs:** support Twilio API key authentication fixes NV-9200 ([#13098](https://github.com/novuhq/novu/pull/13098))
- **dashboard:** self-hosted organization creation policy and instance admin API fixes NV-9096 ([#12967](https://github.com/novuhq/novu/pull/12967))
- **api, worker, ws, dashboard:** implement TLS support across API, worker, and dashboard services with configuration options and environment validation ([#12910](https://github.com/novuhq/novu/pull/12910))
- **dashboard:** suggest the next tier when setting a usage limit fixes NV-9020 ([#12878](https://github.com/novuhq/novu/pull/12878))
- **api-service:** give Human its own email inbox and send caps fixes NV-9021 ([#12861](https://github.com/novuhq/novu/pull/12861))
- **dashboard,api-service,worker:** per-integration content overrides for chat and tool steps fixes NV-8902 ([#12786](https://github.com/novuhq/novu/pull/12786))
- **api-service:** frictionless human channel onboarding fixes NV-8850 ([#12720](https://github.com/novuhq/novu/pull/12720))
- **shared:** count billing quota and usage alerts from the period start fixes NV-8881 ([#12821](https://github.com/novuhq/novu/pull/12821))
- **api-service:** workflow-run usage limits, pause at limit and usage alert settings fixes NV-8858 ([#12740](https://github.com/novuhq/novu/pull/12740))
- **shared:** push provider content overrides with Expo schema fixes NV-8454 ([#12148](https://github.com/novuhq/novu/pull/12148))
- **shared:** add FXMacroData MCP with DCR OAuth ([#12788](https://github.com/novuhq/novu/pull/12788))
- **dashboard:** role changes, multiple owners and leave org on BetterAuth team page ([#12773](https://github.com/novuhq/novu/pull/12773))
- **dashboard,api-service:** add activity feed date and time range filter fixes NV-8801 ([#12707](https://github.com/novuhq/novu/pull/12707))
- **dashboard:** integrate Mintlify assistant widget for AI features fixes NV-8563 ([#12277](https://github.com/novuhq/novu/pull/12277))
- **human-website,api-service,dashboard:** move the invite page into a new Next.js app fixes NV-8900 ([#12764](https://github.com/novuhq/novu/pull/12764))
- **api-service,dashboard,human,dal:** invite page where the invited person picks their channel fixes NV-8893 ([#12751](https://github.com/novuhq/novu/pull/12751))
- **worker:** replace Stripe usage alerts with ClickHouse cron fixes NV-8834 ([#12696](https://github.com/novuhq/novu/pull/12696))

### 🩹 Fixes

- **dashboard:** keep the add-provider channel filter when going back fixes NV-9732 ([#13623](https://github.com/novuhq/novu/pull/13623))
- **dashboard:** match the integration store page padding to the design fixes NV-9730 ([#13622](https://github.com/novuhq/novu/pull/13622))
- **dashboard:** remove the Agents & connectors tab from the integration store fixes NV-9729 ([#13621](https://github.com/novuhq/novu/pull/13621))
- **root:** resolve high minimatch, http-proxy-middleware and moderate fast-xml-parser vulnerabilities fixes NV-9725 ([#13601](https://github.com/novuhq/novu/pull/13601))
- **root:** resolve high engine.io, react-router and glob vulnerabilities fixes NV-9689 ([#13564](https://github.com/novuhq/novu/pull/13564))
- **dashboard:** Copilot tells the truth about what it did, and a message never decides for the user fixes NV-9677 ([#13550](https://github.com/novuhq/novu/pull/13550))
- **dashboard:** per-integration Slack connections in the setup snippet and steadier Copilot focus fixes NV-9675 ([#13549](https://github.com/novuhq/novu/pull/13549))
- **dashboard:** Copilot reads short replies in context and shows choices as clickable rows fixes NV-9638 ([#13509](https://github.com/novuhq/novu/pull/13509))
- **api-service:** enforce the plan's activity retention window on every activity endpoint fixes NV-9635 ([#13511](https://github.com/novuhq/novu/pull/13511))
- **api-service,dashboard:** scope connectionMode list filter without subscriberId fixes NV-9613 ([#13519](https://github.com/novuhq/novu/pull/13519))
- **dashboard:** skip the legacy dashboard redirect when no legacy URL is set fixes NV-9658 ([#13520](https://github.com/novuhq/novu/pull/13520))
- **dashboard:** match the Copilot empty state to the v2 design fixes NV-9596 ([#13470](https://github.com/novuhq/novu/pull/13470))
- **api-service,dashboard:** sync a shared layout once on workflow publish fixes NV-9590 ([#13461](https://github.com/novuhq/novu/pull/13461))
- **dashboard:** animate the Copilot launcher between pill and circle fixes NV-9506 ([#13374](https://github.com/novuhq/novu/pull/13374))
- **api-service,dashboard:** extend the API key revocation policy to subscriber hashes fixes NV-9508 ([#13382](https://github.com/novuhq/novu/pull/13382))
- **shared:** sign bridge requests with every active secret key fixes NV-9458 ([#13312](https://github.com/novuhq/novu/pull/13312))
- **dashboard:** show the Copilot canvas loading bar in popover mode fixes NV-9500 ([#13371](https://github.com/novuhq/novu/pull/13371))
- **dashboard:** animate the Copilot popover open and close fixes NV-9503 ([#13372](https://github.com/novuhq/novu/pull/13372))
- **dashboard,shared:** remove IS_EU agents gate and pass --region eu to novu connect fixes NV-9493 ([#13357](https://github.com/novuhq/novu/pull/13357))
- **dashboard:** open the publish modal's changes tree collapsed fixes NV-9470 ([#13334](https://github.com/novuhq/novu/pull/13334))
- **dashboard:** keep job overrides fallback when resending older activity runs ([#13335](https://github.com/novuhq/novu/pull/13335))
- **dashboard:** stop agent channel setup crashing when it shows a QR code fixes NV-9463 ([#13326](https://github.com/novuhq/novu/pull/13326))
- **root:** upgrade better-auth to 1.7.19 for GHSA-965c-763c-88jm fixes NV-9293 ([#13310](https://github.com/novuhq/novu/pull/13310))
- **dashboard:** install only the dashboard's workspace in the self-hosted Docker build ([#13305](https://github.com/novuhq/novu/pull/13305))
- **dashboard:** copy pnpm patches into the self-hosted Docker build ([#13304](https://github.com/novuhq/novu/pull/13304))
- **dashboard:** show only Updated x ago on publish change cards fixes NV-9398 ([#13250](https://github.com/novuhq/novu/pull/13250))
- **dashboard:** start publish modal change sections collapsed fixes NV-9396 ([#13247](https://github.com/novuhq/novu/pull/13247))
- **dashboard:** remove shortcut badge from need a hand button fixes NV-9384 ([#13241](https://github.com/novuhq/novu/pull/13241))
- **dashboard:** simplify Mintlify embed configuration by removing versioning and integrity checks fixes NV-9308 ([#13177](https://github.com/novuhq/novu/pull/13177))
- **dashboard:** stop the agent outbound provider picker throwing a ReferenceError fixes NV-9346 ([#13214](https://github.com/novuhq/novu/pull/13214))
- **dashboard:** relative times and long-prompt layout in agent conversation lists fixes NV-9319 ([#13182](https://github.com/novuhq/novu/pull/13182))
- **dashboard:** keep Last 7 days selectable across daylight saving fixes NV-9278 ([#13129](https://github.com/novuhq/novu/pull/13129))
- **novu:** handle unknown card types with default branch fixes NV-9193 ([#13080](https://github.com/novuhq/novu/pull/13080))
- **dashboard:** update Mintlify assistant integration and improve trigger visibility handling fixes NV-9093 ([#13073](https://github.com/novuhq/novu/pull/13073))
- **dashboard:** sign web chat tester agent hash when Web Chat HMAC is enabled fixes NV-9143 ([#13021](https://github.com/novuhq/novu/pull/13021))
- **dashboard:** sign dashboard Inbox sessions when In-App HMAC is enabled fixes NV-9134 ([#13019](https://github.com/novuhq/novu/pull/13019))
- **root:** resolve high Node.js Brotli RCE, markdown-it, vite, contextprotocol and moderate sanitize-html, hono vulnerabilities fixes NV-9117 ([#12990](https://github.com/novuhq/novu/pull/12990))
- **dashboard:** enable usage limits save after the first edit fixes NOV-9101 ([#12977](https://github.com/novuhq/novu/pull/12977))
- **dashboard:** redesign help panel components and improved the functionality fixes NV-9093 ([#12961](https://github.com/novuhq/novu/pull/12961))
- **dashboard:** skip chart elements in web chat cards fixes NV-9003 ([#12848](https://github.com/novuhq/novu/pull/12848))
- **docs:** enhance Custom SMTP integration guide with detailed configuration steps and TLS settings fixes DOC-449 ([#12774](https://github.com/novuhq/novu/pull/12774))
- **dashboard:** resolve high @faker-js/faker vulnerability fixes NV-8815 ([#12674](https://github.com/novuhq/novu/pull/12674))
- **dashboard:** sms preview section should not truncate the message preview till 4 lines fixes NV-9002 ([#12873](https://github.com/novuhq/novu/pull/12873))
- **dashboard:** allow forcing Inbox socket type via VITE_WEBSOCKET_TYPE fixes NV-8989 ([#12832](https://github.com/novuhq/novu/pull/12832))
- **dashboard:** prevent Integrate workflow tab crash fixes NV-8856 ([#12731](https://github.com/novuhq/novu/pull/12731))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Claude
- Claude Fable 5.2
- Claude Opus 5.5
- Claude Sonnet 5.5
- Cursor @cursoragent
- Cursor Agent @cursoragent
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Himanshu Garg @merrcury
- Nikita Grossman @nikitagrossman
- Pawan Jain @jainpawan21
- Paweł Tymczuk @LetItRock
- Robert Tidball

## v3.21.1 (2026-11-30)

### 🚀 Features

- **dashboard:** make Copilot answers actionable: linked entities, next-step and Fix buttons, Ask Copilot on rows fixes NV-9642 ([#13513](https://github.com/novuhq/novu/pull/13513))
- **dashboard,shared:** match the Copilot review flow to the design and apply changes on a new message fixes NV-9643 ([#13512](https://github.com/novuhq/novu/pull/13512))
- **dashboard,api-service:** integration store v2 polish fixes NV-9675 ([#13546](https://github.com/novuhq/novu/pull/13546))
- **dashboard:** Copilot access, RBAC and plan limits fixes NV-9646 ([#13514](https://github.com/novuhq/novu/pull/13514))
- **dashboard:** Copilot follow-ups, answer actions and result cards fixes NV-9645 ([#13516](https://github.com/novuhq/novu/pull/13516))
- **dashboard:** move workflows off the legacy Copilot once pending changes are resolved fixes NV-9647 ([#13507](https://github.com/novuhq/novu/pull/13507))
- **dashboard:** open the Copilot on the workflows list and read-only in the editor fixes NV-9609 ([#13493](https://github.com/novuhq/novu/pull/13493))
- **dashboard,api-service:** guided Mailgun setup in the integration store fixes NV-9673 ([#13541](https://github.com/novuhq/novu/pull/13541))
- **api-service,dashboard:** send a welcome message on Slack app home open fixes NV-9670 ([#13538](https://github.com/novuhq/novu/pull/13538))
- **dashboard:** resize, minimize and expand the floating Copilot like Linear fixes NV-9644 ([#13517](https://github.com/novuhq/novu/pull/13517))
- **dashboard,mcp-server:** open the Copilot on the agents pages fixes NV-9602 ([#13488](https://github.com/novuhq/novu/pull/13488))
- **dashboard:** guided Expo Push setup in the integration store fixes NV-9672 ([#13540](https://github.com/novuhq/novu/pull/13540))
- **dashboard:** guided Custom SMTP setup in the integration store fixes NV-9671 ([#13539](https://github.com/novuhq/novu/pull/13539))
- **dashboard:** ask for approval before the Copilot changes an integration fixes NV-9637 ([#13505](https://github.com/novuhq/novu/pull/13505))
- **api-service,dashboard,js,react:** name Copilot chats and rename them when the topic changes fixes NV-9655 ([#13515](https://github.com/novuhq/novu/pull/13515))
- **dashboard,api-service,providers:** redesigned integration store fixes NV-9486 ([#13510](https://github.com/novuhq/novu/pull/13510))
- **api-service,dashboard:** show subscriber session readiness and review lists for signed tokens fixes NV-9437 ([#13479](https://github.com/novuhq/novu/pull/13479))
- **dashboard:** add chat history to the Copilot fixes NV-9624 ([#13518](https://github.com/novuhq/novu/pull/13518))
- **api-service,dashboard,dal,shared:** add the require signed subscriber tokens environment setting fixes NV-9435 ([#13478](https://github.com/novuhq/novu/pull/13478))
- **root:** open the Copilot on the Usage page with a usage tool fixes NV-9603 ([#13486](https://github.com/novuhq/novu/pull/13486))
- **api-service,worker,providers,dashboard,docs:** send trigger files with Slack and Teams chat steps fixes NV-9571 ([#13485](https://github.com/novuhq/novu/pull/13485))
- **root:** force feature flags on in one Novu Box from the PR description ([#13468](https://github.com/novuhq/novu/pull/13468))
- **dashboard:** open the Copilot on the Subscribers page fixes NV-9541 ([#13454](https://github.com/novuhq/novu/pull/13454))
- **api-service,dashboard:** Copilot on the Integrations page fixes NV-9540 ([#13408](https://github.com/novuhq/novu/pull/13408))
- **dashboard,api-service,shared:** open the Copilot on the Activity page fixes NV-9538 ([#13406](https://github.com/novuhq/novu/pull/13406))

### 🩹 Fixes

- **dashboard:** per-integration Slack connections in the setup snippet and steadier Copilot focus fixes NV-9675 ([#13549](https://github.com/novuhq/novu/pull/13549))
- **dashboard:** Copilot reads short replies in context and shows choices as clickable rows fixes NV-9638 ([#13509](https://github.com/novuhq/novu/pull/13509))
- **api-service:** enforce the plan's activity retention window on every activity endpoint fixes NV-9635 ([#13511](https://github.com/novuhq/novu/pull/13511))
- **api-service,dashboard:** scope connectionMode list filter without subscriberId fixes NV-9613 ([#13519](https://github.com/novuhq/novu/pull/13519))
- **dashboard:** skip the legacy dashboard redirect when no legacy URL is set fixes NV-9658 ([#13520](https://github.com/novuhq/novu/pull/13520))
- **dashboard:** match the Copilot empty state to the v2 design fixes NV-9596 ([#13470](https://github.com/novuhq/novu/pull/13470))
- **api-service,dashboard:** sync a shared layout once on workflow publish fixes NV-9590 ([#13461](https://github.com/novuhq/novu/pull/13461))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Claude
- Claude Fable 5.2
- Claude Opus 5.5
- Cursor Agent @cursoragent
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Nikita Grossman @nikitagrossman
- Paweł Tymczuk @LetItRock