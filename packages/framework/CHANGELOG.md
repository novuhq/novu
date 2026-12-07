## v2.15.1 (2026-12-07)

### 🩹 Fixes

- **framework:** load without zod installed fixes NV-9779 ([#13643](https://github.com/novuhq/novu/pull/13643))

### ❤️ Thank You

- Claude Opus 5.5
- Dima Grossman @scopsy

## v2.15.0 (2026-12-07)

### 🚀 Features

- **api-service,dashboard,framework,shared:** forward unhandled platform events and proxy platform API calls fixes NV-9757 ([#13605](https://github.com/novuhq/novu/pull/13605))
- **api-service,dashboard,js,react:** name Copilot chats and rename them when the topic changes fixes NV-9655 ([#13515](https://github.com/novuhq/novu/pull/13515))
- **api-service,dashboard,dal,framework,shared:** agent access rules on every inbound event fixes NV-9430 ([#13341](https://github.com/novuhq/novu/pull/13341))
- **dashboard:** run the workflow editor Copilot on the agent web-chat channel fixes NV-9137 ([#13010](https://github.com/novuhq/novu/pull/13010))
- **api-service:** record every tool call and result in the conversation ledger fixes NV-8713 ([#13128](https://github.com/novuhq/novu/pull/13128))
- **api-service,framework:** stream self-hosted agent replies fixes NV-8219 ([#12847](https://github.com/novuhq/novu/pull/12847))
- **shared:** push provider content overrides with Expo schema fixes NV-8454 ([#12148](https://github.com/novuhq/novu/pull/12148))

### 🩹 Fixes

- **dashboard:** Copilot tells the truth about what it did, and a message never decides for the user fixes NV-9677 ([#13550](https://github.com/novuhq/novu/pull/13550))
- **root:** align @sveltejs/kit devDependency with patched version fixes NV-9531 ([#13426](https://github.com/novuhq/novu/pull/13426))
- **root:** move first-party code to zod 4.6.6 and support zod 4 in framework fixes NV-9162 ([#13389](https://github.com/novuhq/novu/pull/13389))
- **framework:** harden liquid engine defaults fixes NV-9528 ([#13394](https://github.com/novuhq/novu/pull/13394))
- **shared:** sign bridge requests with every active secret key fixes NV-9458 ([#13312](https://github.com/novuhq/novu/pull/13312))
- **root:** fix type errors in five tsup packages and type-check them in build fixes NV-9324 ([#13218](https://github.com/novuhq/novu/pull/13218))
- **framework:** key compiled JSON schemas by content and bound the cache fixes NV-9292 ([#13173](https://github.com/novuhq/novu/pull/13173))
- **framework:** stream agent replies on Next.js Pages Router and other gzip-compressing servers fixes NV-9274 ([#13122](https://github.com/novuhq/novu/pull/13122))
- **framework:** widen ai-sdk/langchain onMessage types for ReplyStream and fix dropped resume replies fixes NV-9197 fixes NV-9202 ([#13084](https://github.com/novuhq/novu/pull/13084))
- **root:** resolve high Node.js Brotli RCE, markdown-it, vite, contextprotocol and moderate sanitize-html, hono vulnerabilities fixes NV-9117 ([#12990](https://github.com/novuhq/novu/pull/12990))
- **framework:** record tool results and allow returning tool approvals in agent() fixes NV-9007 ([#12852](https://github.com/novuhq/novu/pull/12852))
- **framework:** keep delivering agent events after a rejected batch fixes NV-9004 ([#12849](https://github.com/novuhq/novu/pull/12849))
- **framework,application-generic:** show Liquid errors that break preview in the step editor fixes NV-9001 ([#12875](https://github.com/novuhq/novu/pull/12875))
- **framework:** let Liquid dash tags trim newlines in compiled JSON controls fixes NV-9026 ([#12871](https://github.com/novuhq/novu/pull/12871))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Claude Fable 5.2
- Claude Opus 5.5
- Cursor @cursoragent
- Cursor Agent @cursoragent
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Himanshu Garg @merrcury
- Nikita Grossman @nikitagrossman
- Pawan Jain @jainpawan21

## v2.14.0 (2026-09-28)

### 🚀 Features

- **api-service:** rich inbound message content and author metadata fixes NV-8629 ([#12728](https://github.com/novuhq/novu/pull/12728))
- **framework:** re-export Chart, Table and LinkButton card builders fixes NV-8632 ([#12727](https://github.com/novuhq/novu/pull/12727))
- **api-service,framework:** add inbound message edit/delete lifecycle fixes NV-8628 ([#12703](https://github.com/novuhq/novu/pull/12703))
- **providers:** add Google Chat provider and documentation fixes NV-8811 ([#12690](https://github.com/novuhq/novu/pull/12690))
- **root:** Add Photon (iMessage via Spectrum Cloud) channel and agent integration ([#12411](https://github.com/novuhq/novu/pull/12411))
- **api-service:** expose inbound message.replyTo fixes NV-8627 ([#12645](https://github.com/novuhq/novu/pull/12645))
- **framework:** add quoteReply option to ctx.reply() fixes NV-8794 ([#12633](https://github.com/novuhq/novu/pull/12633))

### 🩹 Fixes

- **framework:** treat Chart as a chat JSX primitive and type resolved card nodes fixes NV-8632 ([#12729](https://github.com/novuhq/novu/pull/12729))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Andy
- Cursor @cursoragent
- Nikita Grossman @nikitagrossman
- Pawan Jain

## v2.13.2 (2026-09-07)

### 🩹 Fixes

- **framework:** type outbound agent cards as protocol CardElement instead of Record fixes NV-8745 ([#12525](https://github.com/novuhq/novu/pull/12525))

### ❤️ Thank You

- Adam Chmara @ChmaraX

## v2.13.1 (2026-08-31)

### 🚀 Features

- **api-service,framework,human:** hitl multi-recipient to and invite fixes NV-8697 ([#12475](https://github.com/novuhq/novu/pull/12475))
- **api-service,framework:** hitl agent context helpers fixes NV-8677 ([#12457](https://github.com/novuhq/novu/pull/12457))
- **api-service,framework:** agents vision and file support fixes NV-7810 ([#12423](https://github.com/novuhq/novu/pull/12423))
- **api-service:** structured workflow-origin hydration for agents fixes NV-8608 ([#12371](https://github.com/novuhq/novu/pull/12371))
- **js,react,api:** headless useAgentChat send + open/resume fixes NV-8445 ([#12271](https://github.com/novuhq/novu/pull/12271))
- **dashboard:** hide empty subscriber credential cards fixes NV-8338 ([#12015](https://github.com/novuhq/novu/pull/12015))
- **dashboard,api-service:** add workflow agent assignment fixes NV-8422 ([#12139](https://github.com/novuhq/novu/pull/12139))
- **api-service,worker,framework,providers:** rich chat card delivery flow fixes NV-8386 ([#12142](https://github.com/novuhq/novu/pull/12142))
- **providers:** add Grafana endpoint-routed tool provider fixes NV-8455 ([#12101](https://github.com/novuhq/novu/pull/12101))
- **shared:** chat provider content overrides with Slack schema fixes NV-8397 ([#12103](https://github.com/novuhq/novu/pull/12103))
- **providers:** tool-webhook static and dynamic delivery modes fixes NV-8358 ([#12045](https://github.com/novuhq/novu/pull/12045))
- **framework,api:** emit AgentEvents from self-hosted agents via ingest fixes NV-8360 ([#12062](https://github.com/novuhq/novu/pull/12062))
- **dashboard,api-service,js,react,framework:** novu copilot agent for slack fixes NV-8316 ([#11973](https://github.com/novuhq/novu/pull/11973))
- **providers:** add Ruach SMS provider integration and configuration fixes NV-8351 ([#11937](https://github.com/novuhq/novu/pull/11937))
- **dashboard:** add opt-in per-provider tool content overrides fixes NV-8331 ([#11997](https://github.com/novuhq/novu/pull/11997))
- **shared:** add Tool channel with PagerDuty, Opsgenie and Webhook providers fixes NV-8284 ([#11923](https://github.com/novuhq/novu/pull/11923))

### 🩹 Fixes

- **api-service:** add translations support to sender name and preheader fields fixes NV-8691 ([#12458](https://github.com/novuhq/novu/pull/12458))
- **docs:** enhance agent communication documentation with new channels and capabilities ([#12188](https://github.com/novuhq/novu/pull/12188))
- **novu:** resolve LangChain Turbopack dynamic import failure fixes NV-8430 ([#12126](https://github.com/novuhq/novu/pull/12126))
- **worker:** wire steps namespace into HTTP request compile context fixes NV-8364 ([#12052](https://github.com/novuhq/novu/pull/12052))
- **framework:** resolve next/server ESM import for Next.js fixes NV-8366 ([#12053](https://github.com/novuhq/novu/pull/12053))
- **framework:** digest filter renders "and 0 others" when maxNames covers all items ([#11984](https://github.com/novuhq/novu/pull/11984))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- David Onifade @zyzer01
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Nikita Grossman @nikitagrossman
- Pawan Jain
- Paweł Tymczuk @LetItRock
- WinkleMad @winklemad

## v2.13.0 (2026-07-16)

### 🚀 Features

- **framework:** keep serverless agent turns alive via waitUntil fixes NV-8313 ([#11963](https://github.com/novuhq/novu/pull/11963))

### 🩹 Fixes

- **api-service,framework:** card-only agent replies fail on Telegram fixes NV-8308 ([#11958](https://github.com/novuhq/novu/pull/11958))

### ❤️ Thank You

- Dima Grossman @scopsy

## v2.12.1 (2026-07-15)

### 🚀 Features

- **framework:** add Hono serve adapter fixes NV-8283 ([#11921](https://github.com/novuhq/novu/pull/11921))

### 🩹 Fixes

- **framework:** remove doubled separator in digest filter 3-item branch ([#11925](https://github.com/novuhq/novu/pull/11925))

### ❤️ Thank You

- Dima Grossman @scopsy
- Rup Sarmah @sarmah-rup

## v2.12.0 (2026-07-13)

### 🚀 Features

- **framework,api-service:** auto-report self-hosted agent turn errors fixes NV-8265 ([#11889](https://github.com/novuhq/novu/pull/11889))
- **root:** Add Sendblue (iMessage/SMS) channel and agent integration fixes NV-8241 ([#11882](https://github.com/novuhq/novu/pull/11882))
- **providers:** add Anypost email provider fixes NV-8270 ([#11712](https://github.com/novuhq/novu/pull/11712))
- **framework:** support AI SDK v7 in @novu/framework/ai-sdk fixes NV-8222 ([#11860](https://github.com/novuhq/novu/pull/11860))
- **framework:** add agent langchain adapter fixes NV-8208 ([#11824](https://github.com/novuhq/novu/pull/11824))
- **framework,api-service:** self-hosted Slack-native tool approval cards fixes NV-8204 ([#11805](https://github.com/novuhq/novu/pull/11805))
- **framework,api-service:** improve self-hosted tool approval card cleanup fixes NV-8199 ([#11788](https://github.com/novuhq/novu/pull/11788))
- **framework,api-service:** expose delete message on self-hosted agent reply contract fixes NV-8197 ([#11787](https://github.com/novuhq/novu/pull/11787))
- **framework,api-service:** self-hosted tool approval consistency and remove plan cards fixes NV-8164 ([#11768](https://github.com/novuhq/novu/pull/11768))
- **framework:** self-hosted tool approval for the ai-sdk agent flavor fixes NV-8148 ([#11733](https://github.com/novuhq/novu/pull/11733))
- **dashboard:** support actor variables in step content editor fixes NV-8143 ([#11709](https://github.com/novuhq/novu/pull/11709))
- **framework,api-service:** unified plan progress via ctx.plan fixes NV-8129 ([#11676](https://github.com/novuhq/novu/pull/11676))
- **framework:** self-hosted brain-controlled typing indicator fixes NV-8128 ([#11671](https://github.com/novuhq/novu/pull/11671))
- **framework:** add @novu/framework/ai-sdk agent plugin fixes NV-8117 ([#11656](https://github.com/novuhq/novu/pull/11656))
- **api-service:** on-demand MCP OAuth, per-session tools, and connect card UX fixes NV-8002 ([#11567](https://github.com/novuhq/novu/pull/11567))

### 🩹 Fixes

- **framework:** use error.issues in ZodValidator for zod v4 compatibility ([#11891](https://github.com/novuhq/novu/pull/11891))
- **api-service:** resolve windows build syntax and optimize empty subscriber search. ([#11890](https://github.com/novuhq/novu/pull/11890))
- **root:** bump vitest devDependency range to ^4.1.0 to close advisories fixes NV-8196 ([#11785](https://github.com/novuhq/novu/pull/11785))
- **framework:** apply controllerDecorators in NovuModule.registerAsync fixes NV-7543 ([#11497](https://github.com/novuhq/novu/pull/11497))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Dan Stevens
- Dima Grossman @scopsy
- Mahin Anowar @MahinAnowar
- Nikita Grossman @nikitagrossman
- Pawan Jain
- Paweł Tymczuk @LetItRock
- Siddharth Pandey @Siddharth3011

## v2.11.1 (2026-06-10)

### 🚀 Features

- **framework:** allow passing a custom logger to the client fixes NV-7963 ([#11440](https://github.com/novuhq/novu/pull/11440))
- **api-service, framework:** expose email raw payload and resolved routing in agent context (fixes NV-7951) ([#11422](https://github.com/novuhq/novu/pull/11422))
- **api-service:** agent card+files delivery and portless agent fixes fixes NV-7721 ([#11186](https://github.com/novuhq/novu/pull/11186))
- **api-service, dashboard:** new telegram provider agents ([#11112](https://github.com/novuhq/novu/pull/11112))
- **shared:** add ctx.metadata.delete(), clear(), get(), and current fixes NV-7501 ([#10971](https://github.com/novuhq/novu/pull/10971))
- **framework:** improve agent framework DX and starter template fixes NV-7451 ([#11003](https://github.com/novuhq/novu/pull/11003))
- **api:** implement Slack quick setup endpoint and related UI components ([#10967](https://github.com/novuhq/novu/pull/10967))
- **js:** add discriminated AgentContext types per handler fixes NV-7509 ([#10974](https://github.com/novuhq/novu/pull/10974))
- **framework:** expose sourceMessageId on action events (ctx.action.sourceMessageId) fixes NV-7500 ([#10973](https://github.com/novuhq/novu/pull/10973))
- **framework:** promise reply syntax — return value as reply fixes NV-7384 ([#10887](https://github.com/novuhq/novu/pull/10887))
- **framework:** add ctx.addReaction() to the agent SDK fixes NV-7411 ([#10882](https://github.com/novuhq/novu/pull/10882))
- **api-service:** implement ctx.trigger() workflow execution fixes NV-7388 ([#10815](https://github.com/novuhq/novu/pull/10815))
- **api-service,dashboard,dal,shared:** implement domain management ([#10793](https://github.com/novuhq/novu/pull/10793))
- **dashboard,api:** onboarding workflow suggestions fixes NV-7394 ([#10805](https://github.com/novuhq/novu/pull/10805))
- **novu:** print next-steps guide after init scaffolding ([#10776](https://github.com/novuhq/novu/pull/10776))
- **api,framework:** replace ctx.update with replyHandle.edit ([#10773](https://github.com/novuhq/novu/pull/10773))
- **api,shared,framework:** add WhatsApp support for agent conversations fixes NV-7374 ([#10751](https://github.com/novuhq/novu/pull/10751))
- **dashboard,novu:** pin CLI framework version and use rc tag for pre-release ([#10747](https://github.com/novuhq/novu/pull/10747))
- **api-service:** per-agent bridge URL with dev/production toggle fixes NV-7373 ([#10740](https://github.com/novuhq/novu/pull/10740))
- **api-service,framework:** agent onReaction event fixes NV-7370 ([#10733](https://github.com/novuhq/novu/pull/10733))
- **api-service,framework:** add rich content support and onAction handler for agent cards fixes NV-7363 ([#10727](https://github.com/novuhq/novu/pull/10727))
- **framework:** add agent support to @novu/framework SDK fixes NV-7358 ([#10710](https://github.com/novuhq/novu/pull/10710))
- **api-service:** integrate system environment variables fixes NV-7312 ([#10521](https://github.com/novuhq/novu/pull/10521))
- **api-service,dashboard,novu,framework:** extend step resolver support to delay, digest, and throttle step types fixes NV-7268 ([#10507](https://github.com/novuhq/novu/pull/10507))
- **api-service:** add env parameter to framework resources fixes NV-7281 ([#10489](https://github.com/novuhq/novu/pull/10489))
- **api-service:** implement environment variables management fixes NV-7234 ([#10328](https://github.com/novuhq/novu/pull/10328))
- **framework:** export param types fixes NV-7261 ([#10407](https://github.com/novuhq/novu/pull/10407))
- **novu,framework:** align step resolver handlers with framework steps fixes NV-7235 ([#10286](https://github.com/novuhq/novu/pull/10286))
- **api-service,dashboard,novu:** extend step resolver to all steps fixes NV-7187 ([#10271](https://github.com/novuhq/novu/pull/10271))
- **api-service:** implement  HTTP destination step type fixes NV-7189 ([#10183](https://github.com/novuhq/novu/pull/10183))
- **api-service,dashboard,framework:** align step resolver scaffolding with framework fixes NV-7116 ([#10136](https://github.com/novuhq/novu/pull/10136))
- **api-service:** monthly usage digest email fixes NV-6933 ([#10042](https://github.com/novuhq/novu/pull/10042))
- **api-service, worker, dashboard:** custom sender name in email step on new dashboard fixes NV-6950 ([#9962](https://github.com/novuhq/novu/pull/9962))

### 🩹 Fixes

- **api:** bump chat SDK to 4.30.0 and enable WhatsApp typing fixes NV-7977 ([#11473](https://github.com/novuhq/novu/pull/11473))
- **shared:** Properly parse signed bridge request timestamp to enable replay protection fixes NV-7568 ([#11120](https://github.com/novuhq/novu/pull/11120))
- **shared:** preserve JSON-stringified control values containing quotes fixes NV-7638 ([#11095](https://github.com/novuhq/novu/pull/11095))
- **framework:** remove duplicate message from AgentMessageContext fixes NV-7544 ([#11010](https://github.com/novuhq/novu/pull/11010))
- **api-service,dashboard,shared:** support agent file delivery fixes NV-7457 ([#10945](https://github.com/novuhq/novu/pull/10945))
- **framework:** clean up AgentDeliveryError message to avoid logging raw response bodies ([#10907](https://github.com/novuhq/novu/pull/10907))
- **root:** resolve high liquidjs and moderate postcss vulnerabilities ([#10874](https://github.com/novuhq/novu/pull/10874))
- **framework:** unify text and markdown making markdown the default fixes NV-7392 ([#10880](https://github.com/novuhq/novu/pull/10880))
- **api-service:** surface provider delivery errors in agents flow fixes NV-7410 ([#10877](https://github.com/novuhq/novu/pull/10877))
- **root:** resolve high/moderate liquidjs and nodemailer vulnerabilities ([#10625](https://github.com/novuhq/novu/pull/10625))
- **framework:** Add error handling to mockSchema call ([#10512](https://github.com/novuhq/novu/pull/10512))
- **application-generic,framework,dashboard:** disable AJV strict mode for user schemas and remove noisy console.error ([#10426](https://github.com/novuhq/novu/pull/10426))
- **root:** resolve moderate lodash, ajv, and express vulnerabilities ([#10360](https://github.com/novuhq/novu/pull/10360))
- **root:** resolve high liquidjs vulnerability ([#10263](https://github.com/novuhq/novu/pull/10263))
- **worker:** Normalize malformed closing tags ([#10251](https://github.com/novuhq/novu/pull/10251))
- **worker:** Xss sanitization improvement ([#10137](https://github.com/novuhq/novu/pull/10137))
- **worker:** optimizations for bridge handler usecase ([#9735](https://github.com/novuhq/novu/pull/9735))
- **api-service:** add skipOutputEscape option to createLiquidEngine ([#9736](https://github.com/novuhq/novu/pull/9736))
- **framework:** Liquid output escaping for special JSON characters including " ([#9730](https://github.com/novuhq/novu/pull/9730))
- **framework:** repair invalid JSON strings in control data fixes NV-6904 ([#9632](https://github.com/novuhq/novu/pull/9632))
- **framework, web:** novu framework flows are not showing in the local studio due CORS fixes NV-6945 ([#9626](https://github.com/novuhq/novu/pull/9626))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Nikita Grossman @nikitagrossman
- Paweł Tymczuk @LetItRock
- Rayan Salhab

## 2.10.0 (2026-03-27)

### 🚀 Features

- **framework:** export param types fixes NV-7261 ([#10407](https://github.com/novuhq/novu/pull/10407))
- **novu,framework:** align step resolver handlers with framework steps fixes NV-7235 ([#10286](https://github.com/novuhq/novu/pull/10286))
- **api-service,dashboard,framework:** align step resolver scaffolding with framework fixes NV-7116 ([#10136](https://github.com/novuhq/novu/pull/10136))

### 🩹 Fixes

- **framework:** disable AJV strict mode for user schemas and remove noisy console.error ([#10426](https://github.com/novuhq/novu/pull/10426))
- **framework:** Liquid output escaping for special JSON characters including `"` ([#9730](https://github.com/novuhq/novu/pull/9730))
- **framework:** repair invalid JSON strings in control data fixes NV-6904 ([#9632](https://github.com/novuhq/novu/pull/9632))
- **framework:** fix CORS issue preventing flows from showing in local studio fixes NV-6945 ([#9626](https://github.com/novuhq/novu/pull/9626))
- **framework:** security patch for next.js dependency ([#9753](https://github.com/novuhq/novu/pull/9753))
- **root:** resolve high liquidjs vulnerability ([#10263](https://github.com/novuhq/novu/pull/10263))
- **root:** resolve moderate lodash, ajv, and express vulnerabilities ([#10360](https://github.com/novuhq/novu/pull/10360))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge

## 2.9.0 (2025-12-02)

### 🚀 Features

- **api,framework:** translations - support liquid filters & nesting fixes NV-6870 ([#9575](https://github.com/novuhq/novu/pull/9575))

### 🩹 Fixes

- **worker:** sanitize img tags to prevent xss fixes NV-6883 ([#9483](https://github.com/novuhq/novu/pull/9483))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Dima Grossman @scopsy

## 2.6.6 (2025-02-25)

### 🚀 Features

- **api-service:** system limits & update pricing pages ([#7718](https://github.com/novuhq/novu/pull/7718))
- **root:** add no only github action ([#7692](https://github.com/novuhq/novu/pull/7692))

### 🩹 Fixes

- **root:** unhandled promise reject and undefined ff kind ([#7732](https://github.com/novuhq/novu/pull/7732))
- **api-service:** remove only on e2e ([#7691](https://github.com/novuhq/novu/pull/7691))

### ❤️ Thank You

- GalTidhar @tatarco
- George Djabarov @djabarovgeorge


## 2.6.5 (2025-02-07)

### 🚀 Features

- Update README.md ([bb63172dd](https://github.com/novuhq/novu/commit/bb63172dd))
- **readme:** Update README.md ([955cbeab0](https://github.com/novuhq/novu/commit/955cbeab0))
- **dashboard:** Digest liquid helper and popover handler ([#7439](https://github.com/novuhq/novu/pull/7439))
- quick start updates readme ([88b3b6628](https://github.com/novuhq/novu/commit/88b3b6628))
- **readme:** update readme ([e5ea61812](https://github.com/novuhq/novu/commit/e5ea61812))
- **api-service:** add internal sdk ([#7599](https://github.com/novuhq/novu/pull/7599))
- **dashboard:** step conditions editor ui ([#7502](https://github.com/novuhq/novu/pull/7502))
- **api:** add query parser ([#7267](https://github.com/novuhq/novu/pull/7267))
- **api:** Nv 5033 additional removal cycle found unneeded elements ([#7283](https://github.com/novuhq/novu/pull/7283))
- **api:** Nv 4966 e2e testing happy path - messages ([#7248](https://github.com/novuhq/novu/pull/7248))
- **dashboard:** Implement email step editor & mini preview ([#7129](https://github.com/novuhq/novu/pull/7129))
- **api:** converted bulk trigger to use SDK ([#7166](https://github.com/novuhq/novu/pull/7166))
- **application-generic:** add SUBSCRIBER_WIDGET_JWT_EXPIRATION_TIME env variable ([#7105](https://github.com/novuhq/novu/pull/7105))

### 🩹 Fixes

- **js:** Await read action in Inbox ([#7653](https://github.com/novuhq/novu/pull/7653))
- **api:** duplicated subscribers created due to race condition ([#7646](https://github.com/novuhq/novu/pull/7646))
- **api-service:** add missing environment variable ([#7553](https://github.com/novuhq/novu/pull/7553))
- **api:** Fix failing API e2e tests ([78c385ec7](https://github.com/novuhq/novu/commit/78c385ec7))
- **api-service:** E2E improvements ([#7461](https://github.com/novuhq/novu/pull/7461))
- **novu:** automatically create indexes on startup ([#7431](https://github.com/novuhq/novu/pull/7431))
- **api:** @novu/api -> @novu/api-service ([#7348](https://github.com/novuhq/novu/pull/7348))
- **framework:** Remove @novu/shared dependency temporarily ([#7337](https://github.com/novuhq/novu/pull/7337))

### ❤️ Thank You

- Aminul Islam @AminulBD
- Dima Grossman @scopsy
- GalTidhar @tatarco
- George Desipris @desiprisg
- George Djabarov @djabarovgeorge
- Lucky @L-U-C-K-Y
- Pawan Jain
- Paweł Tymczuk @LetItRock
- Sokratis Vidros @SokratisVidros


## 2.5.3 (2024-12-24)

### 🩹 Fixes

- **framework:** Remove @novu/shared dependency temporarily ([#7337](https://github.com/novuhq/novu/pull/7337))

### ❤️ Thank You

- GalTidhar @tatarco
- George Desipris @desiprisg
- George Djabarov @djabarovgeorge
- Pawan Jain
- Sokratis Vidros @SokratisVidros


## 2.5.2 (2024-11-26)

### 🚀 Features

- **dashboard:** Codemirror liquid filter support ([#7122](https://github.com/novuhq/novu/pull/7122))
- **root:** add support chat app ID to environment variables in d… ([#7120](https://github.com/novuhq/novu/pull/7120))
- **root:** Add base Dockerfile for GHCR with Node.js and dependencies ([#7100](https://github.com/novuhq/novu/pull/7100))

### 🩹 Fixes

- **api:** Migrate subscriber global preferences before workflow preferences ([#7118](https://github.com/novuhq/novu/pull/7118))
- **api, dal, framework:** fix the uneven and unused dependencies ([#7103](https://github.com/novuhq/novu/pull/7103))

### 🧱 Updated Dependencies

- Updated @novu/shared to 2.1.4

### ❤️  Thank You

- George Desipris @desiprisg
- Himanshu Garg @merrcury
- Richard Fontein @rifont

## 2.0.2 (2024-11-19)

### 🚀 Features

- **framework:** Expose `Workflow` resource type in public API ([#6983](https://github.com/novuhq/novu/pull/6983))
- **api:** Fix previous steps ([#6905](https://github.com/novuhq/novu/pull/6905))
- **api:** Billing alerts on usage emails ([#6883](https://github.com/novuhq/novu/pull/6883))
- **framework:** Support Next.js 15 with Turbopack dev server ([#6894](https://github.com/novuhq/novu/pull/6894))
- **api:** Add Error Handling 2XX issues ([#6884](https://github.com/novuhq/novu/pull/6884))
- **framework:** Add support for specifying mock results ([#6878](https://github.com/novuhq/novu/pull/6878))
- **framework:** CJS/ESM for framework ([#6707](https://github.com/novuhq/novu/pull/6707))
- **api:** Add preview endpoint ([#6648](https://github.com/novuhq/novu/pull/6648))
- **framework, web, application-generic:** Propagate Bridge server errors to Bridge client ([#6726](https://github.com/novuhq/novu/pull/6726))
- **framework, api, web, application-generic:** Add `name` and `description` to Framework workflow options ([#6708](https://github.com/novuhq/novu/pull/6708))
- **framework:** Add NestJS `serve` handler ([#6654](https://github.com/novuhq/novu/pull/6654))
- **framework:** Add `disableOutputSanitization` flag for channel step definitions ([#6521](https://github.com/novuhq/novu/pull/6521))
- **api:** create step-schemas module ([#6482](https://github.com/novuhq/novu/pull/6482))
- **shared, web, application-generic:** Create util for building preferences ([#6503](https://github.com/novuhq/novu/pull/6503))
- **framework:** Change framework capitalization: in_app -> inApp ([#6477](https://github.com/novuhq/novu/pull/6477))
- **framework:** cta support with target ([#6394](https://github.com/novuhq/novu/pull/6394))
- **framework:** Add `preferences` to `workflow` builder ([#6326](https://github.com/novuhq/novu/pull/6326))
- **framework,js:** expose the data property on the in-app step and notification object ([#6391](https://github.com/novuhq/novu/pull/6391))
- **novui, web, framework:** Step control autocomplete ([#6330](https://github.com/novuhq/novu/pull/6330))
- **api:** add usage of bridge provider options in send message usecases a… ([#6062](https://github.com/novuhq/novu/pull/6062))
- **framework:** Add new Inbox properties to `step.inApp` schema ([#6075](https://github.com/novuhq/novu/pull/6075))
- **framework, api, worker, application-generic, dal:** Support workflow tags in Framework ([#6195](https://github.com/novuhq/novu/pull/6195))
- **web,novui:** initial implementation of var autocomplete in controls ([#6097](https://github.com/novuhq/novu/pull/6097))
- **framework:** add sanitize html to step output ([#6082](https://github.com/novuhq/novu/pull/6082))
- **framework:** add lambda handler ([#6053](https://github.com/novuhq/novu/pull/6053))
- **framework:** add first five schemas for providers ([#6039](https://github.com/novuhq/novu/pull/6039))
- **framework:** add generic support for providers ([#6021](https://github.com/novuhq/novu/pull/6021))
- Enhance Vercel env handling and add test cases ([#5942](https://github.com/novuhq/novu/pull/5942))
- **framework:** Add trigger capability to defined workflows ([#5877](https://github.com/novuhq/novu/pull/5877))
- **web:** add controls to the preview ([#5884](https://github.com/novuhq/novu/pull/5884))
- **framework:** add trigger action ([#5839](https://github.com/novuhq/novu/pull/5839))
- **framework:** update novu framework headers ([#5837](https://github.com/novuhq/novu/pull/5837))
- **framework:** Set `strictAuthentication` to false when `process.env.NODE_ENV==='development'` ([#5813](https://github.com/novuhq/novu/pull/5813))
- **framework:** Add cron expression helper type ([#5811](https://github.com/novuhq/novu/pull/5811))
- **framework:** Add Zod support ([#5806](https://github.com/novuhq/novu/pull/5806))
- **framework:** add auto deterministic preview for required payload variables ([#5743](https://github.com/novuhq/novu/pull/5743))
- **framework,worker:** add digest parity ([#5765](https://github.com/novuhq/novu/pull/5765))
- **framework:** allow compiling for preview mode ([1e2403286](https://github.com/novuhq/novu/commit/1e2403286))

### 🩹 Fixes

- **framework:** Ensure missing schemas return unknown record type ([#6912](https://github.com/novuhq/novu/pull/6912))
- **framework:** Prevent adding duplicate workflows ([#6913](https://github.com/novuhq/novu/pull/6913))
- **framework:** Stop validating controls for non previewed step ([#6876](https://github.com/novuhq/novu/pull/6876))
- **framework:** Polish secretKey and apiUrl resolution ([#6819](https://github.com/novuhq/novu/pull/6819))
- **framework:** Explicitly exit workflow evaluation early after evaluating specified `stepId` ([#6808](https://github.com/novuhq/novu/pull/6808))
- **framework:** Resolve CJS issues this time with json-schema-faker ([#6766](https://github.com/novuhq/novu/pull/6766))
- **framework:** Experiement with importing json-schema-faker ([#6762](https://github.com/novuhq/novu/pull/6762))
- **framework:** Specify `zod-to-json-schema` as a dependency ([#6741](https://github.com/novuhq/novu/pull/6741))
- **framework:** Support json values in LiquidJS templates ([#6714](https://github.com/novuhq/novu/pull/6714))
- **framework:** Default to health action ([#6634](https://github.com/novuhq/novu/pull/6634))
- **root:** Build only public packages during preview deployments ([#6590](https://github.com/novuhq/novu/pull/6590))
- **framework,dal:** fix the default redirect behaviour, support absolute and relative paths ([#6443](https://github.com/novuhq/novu/pull/6443))
- **framework, node:** Make the `payload` property optional during trigger ([#6384](https://github.com/novuhq/novu/pull/6384))
- **framework:** Stop requiring default properties to be specified in outputs ([#6373](https://github.com/novuhq/novu/pull/6373))
- **framework:** Ensure steps after skipped steps are executed ([#6371](https://github.com/novuhq/novu/pull/6371))
- **framework:** add locale to subscriber ([#6165](https://github.com/novuhq/novu/pull/6165))
- **framework:** remove pnpm install enforcement ([#6215](https://github.com/novuhq/novu/pull/6215))
- **framework:** Remove only failing validation properties and simplify Slack schema ([#6160](https://github.com/novuhq/novu/pull/6160))
- **framework:** Make step channel output sanitization more permissive ([#6106](https://github.com/novuhq/novu/pull/6106))
- **framework:** twilio schema in framework ([#6065](https://github.com/novuhq/novu/pull/6065))
- **framework:** Add `OPTIONS` endpoint for Sveltekit, improve `serve` typedoc ([#5971](https://github.com/novuhq/novu/pull/5971))
- **framework:** Remove compile time secret key check ([#5932](https://github.com/novuhq/novu/pull/5932))
- **framework:** Add missing `peerDependencies` and fix dynamic imports ([#5883](https://github.com/novuhq/novu/pull/5883))
- **framework:** fetch bad request response ([#5881](https://github.com/novuhq/novu/pull/5881))
- add ability to specify api url ([c0ff212f4](https://github.com/novuhq/novu/commit/c0ff212f4))
- **framework:** add json parse ([#5853](https://github.com/novuhq/novu/pull/5853))
- update version of framework release ([7b2e41cd6](https://github.com/novuhq/novu/commit/7b2e41cd6))

### 🔥 Performance

- **framework:** Replace all computed property keys with static declarations ([#6926](https://github.com/novuhq/novu/pull/6926))

### ❤️  Thank You

- Biswajeet Das @BiswaViraj
- David Söderberg @davidsoderberg
- Denis Kralj @denis-kralj-novu
- Dima Grossman @scopsy
- Gali Ainouz Baum
- GalTidhar @tatarco
- George Djabarov @djabarovgeorge
- Joel Anton
- Lucky @L-U-C-K-Y
- Paweł Tymczuk @LetItRock
- Richard Fontein @rifont
- Sokratis Vidros @SokratisVidros