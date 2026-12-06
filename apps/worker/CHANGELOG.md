## v2.15.0 (2026-12-06)

### 🚀 Features

- **application-generic,ws,socket-worker:** refuse socket sessions without a subscriber token while required fixes NV-9436 ([#13596](https://github.com/novuhq/novu/pull/13596))
- **api-service,dashboard,dal,shared:** add the require signed subscriber tokens environment setting fixes NV-9435 ([#13478](https://github.com/novuhq/novu/pull/13478))
- **api-service,worker,providers,dashboard,docs:** send trigger files with Slack and Teams chat steps fixes NV-9571 ([#13485](https://github.com/novuhq/novu/pull/13485))
- **worker,shared:** always remove invalid push device tokens fixes NV-9592 ([#13463](https://github.com/novuhq/novu/pull/13463))
- **worker:** name standard worker transactions by job type ([68623f5f84](https://github.com/novuhq/novu/commit/68623f5f84))
- **api-service,worker,dal,shared:** write job status changes to step_runs_v2 fixes NV-9311 ([#13205](https://github.com/novuhq/novu/pull/13205))
- **api-service,worker,dal,shared:** store trigger overrides once per workflow run fixes NV-9310 ([#13179](https://github.com/novuhq/novu/pull/13179))
- **api, worker, ws, dashboard:** implement TLS support across API, worker, and dashboard services with configuration options and environment validation ([#12910](https://github.com/novuhq/novu/pull/12910))
- **api-service,human-dashboard,@agentinbox/cli:** create an Agent Inbox at the chosen address fixes NV-9032 ([#12932](https://github.com/novuhq/novu/pull/12932))
- **api-service:** pin Agent Inbox mail to its own domain fixes NV-8908 ([#12896](https://github.com/novuhq/novu/pull/12896))
- **api-service:** give Human its own email inbox and send caps fixes NV-9021 ([#12861](https://github.com/novuhq/novu/pull/12861))
- **dashboard,api-service,worker:** per-integration content overrides for chat and tool steps fixes NV-8902 ([#12786](https://github.com/novuhq/novu/pull/12786))
- **shared:** push provider content overrides with Expo schema fixes NV-8454 ([#12148](https://github.com/novuhq/novu/pull/12148))
- **worker:** replace Stripe usage alerts with ClickHouse cron fixes NV-8834 ([#12696](https://github.com/novuhq/novu/pull/12696))

### 🩹 Fixes

- **worker,application-generic:** keep trigger attachments until every subscriber is done fixes NV-8838 ([#13604](https://github.com/novuhq/novu/pull/13604))
- **providers:** block local file reads and Novu-credential abuse via tenant overrides fixes NV-9676 ([#13547](https://github.com/novuhq/novu/pull/13547))
- **worker:** pass context, actor and env to deferred step skip checks fixes NV-9588 ([#13474](https://github.com/novuhq/novu/pull/13474))
- **worker:** tag every job's log lines and New Relic transaction with the org and environment fixes NV-9594 ([#13469](https://github.com/novuhq/novu/pull/13469))
- **worker:** send the job payload to the bridge when extending a delay to the subscriber schedule fixes NV-9589 ([#13466](https://github.com/novuhq/novu/pull/13466))
- **api-service,worker:** rebuild ClickHouse test tables each run and match the code schemas to the migrations fixes NV-9573 ([#13441](https://github.com/novuhq/novu/pull/13441))
- **worker:** send WhatsApp when an override recipient is set without a subscriber phone fixes NV-9530 ([#13413](https://github.com/novuhq/novu/pull/13413))
- **shared:** sign bridge requests with every active secret key fixes NV-9458 ([#13312](https://github.com/novuhq/novu/pull/13312))
- **worker,providers:** remove FCM tokens rejected as "Device unregistered" fixes NV-8760 ([#13361](https://github.com/novuhq/novu/pull/13361))
- **worker:** await outbound Svix webhooks again in send-message steps fixes NV-9484 ([#13353](https://github.com/novuhq/novu/pull/13353))
- **worker:** stub stepRunV2Writer in RunJob spec to stop worker unit tests OOM ([#13328](https://github.com/novuhq/novu/pull/13328))
- **worker:** sanitize HTML in legacy v1 in-app content fixes NV-9461 ([#13318](https://github.com/novuhq/novu/pull/13318))
- **worker:** send SMS when an override destination is set without a subscriber phone fixes NV-9397 ([#13248](https://github.com/novuhq/novu/pull/13248))
- **worker:** include workflowId on push webhooks fixes NV-9353 ([#13225](https://github.com/novuhq/novu/pull/13225))
- **inbound-mail,api-service,worker:** accept valid DKIM signatures and check the sender's domain fixes NV-9222 ([#13216](https://github.com/novuhq/novu/pull/13216))
- **worker:** attribute usage volume to the sending provider fixes NV-9305 ([#13169](https://github.com/novuhq/novu/pull/13169))
- **root:** resolve high Node.js Brotli RCE, markdown-it, vite, contextprotocol and moderate sanitize-html, hono vulnerabilities fixes NV-9117 ([#12990](https://github.com/novuhq/novu/pull/12990))
- **worker:** apply nested trigger provider overrides to SMS sends fixes NV-7395 ([#12929](https://github.com/novuhq/novu/pull/12929))
- **worker:** resolve push integration routing overrides before channel selection fixes NV-9054 ([#12895](https://github.com/novuhq/novu/pull/12895))
- **dashboard:** resolve high @faker-js/faker vulnerability fixes NV-8815 ([#12674](https://github.com/novuhq/novu/pull/12674))
- **api, worker, ws:** set abortOnError to false in bootstrap to prevent process abort and improve error reporting ([#12820](https://github.com/novuhq/novu/pull/12820))

### 🔥 Performance

- **worker:** cut DB and network waits from channel step execution fixes NV-9484 ([#13347](https://github.com/novuhq/novu/pull/13347))
- **worker:** skip class-transformer deep copy on hot-path commands ([#13271](https://github.com/novuhq/novu/pull/13271))
- **worker:** skip preference-disabled steps before the bridge call ([#13273](https://github.com/novuhq/novu/pull/13273))
- **api-service:** reuse compiled JSON schema validators fixes NV-9206 ([#13090](https://github.com/novuhq/novu/pull/13090))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Claude Fable 5.2
- Claude Opus 5.5
- Cursor @cursoragent
- Cursor Agent @cursoragent
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Himanshu Garg @merrcury
- Najeeb Ullah @NajibbUllah
- Nikita Grossman @nikitagrossman
- Pawan Jain @jainpawan21
- Paweł Tymczuk @LetItRock