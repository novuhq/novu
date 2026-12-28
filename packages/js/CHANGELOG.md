## v3.23.0 (2026-12-28)

### 🚀 Features

- **dashboard,api-service,js,shared,dal:** show the real Inbox with the app's theme in the setup preview ([#13951](https://github.com/novuhq/novu/pull/13951))
- **js,react:** deprecate hash props in favour of subscriber tokens, do not merge before GA fixes NV-9812 ([#13687](https://github.com/novuhq/novu/pull/13687))

### 🩹 Fixes

- **api-service,js:** move Slack connections on reconnect, fix the app home welcome and Disconnect fixes NV-9680 ([#13580](https://github.com/novuhq/novu/pull/13580))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Claude Fable 5.2
- Claude Haiku 5.5
- George Djabarov @djabarovgeorge
- Nikita Grossman @nikitagrossman

## v3.22.0 (2026-12-15)

### 🚀 Features

- **js,react,api-service:** show a subscriber token notice in Novu components fixes NV-9833 ([#13712](https://github.com/novuhq/novu/pull/13712))
- **js:** keep the Inbox session out of the socket URL fixes NV-9448 ([#13657](https://github.com/novuhq/novu/pull/13657))
- **api-service,dashboard,js:** new Production environments require signed subscriber tokens fixes NV-9807 ([#13690](https://github.com/novuhq/novu/pull/13690))
- **js,react:** switch context on a token session with novu.changeContext() fixes NV-9822 ([#13708](https://github.com/novuhq/novu/pull/13708))
- **js:** time out a token source that never answers fixes NV-9685 ([#13664](https://github.com/novuhq/novu/pull/13664))
- **js,react:** sign out with signOut(), sign in with signIn(), and treat a refused token route as signed out fixes NV-9686 ([#13599](https://github.com/novuhq/novu/pull/13599))
- **react-native,js:** sign in with subscriber tokens and reconnect on app foreground fixes NV-9440 ([#13582](https://github.com/novuhq/novu/pull/13582))
- **js,react:** reject subscriber and hash props with a token source, warn on ignored connect context fixes NV-9719 ([#13595](https://github.com/novuhq/novu/pull/13595))
- **api-service,application-generic,js:** refuse browser sessions without a subscriber token while required fixes NV-9436 ([#13581](https://github.com/novuhq/novu/pull/13581))
- **js,react:** request a context from the token route with a context prop fixes NV-9707 ([#13579](https://github.com/novuhq/novu/pull/13579))
- **js,react:** keep the Inbox live across a session expiry and socket reconnects fixes NV-9656 ([#13563](https://github.com/novuhq/novu/pull/13563))

### 🩹 Fixes

- **js,react,dashboard:** fix subscriber token bugs and AI prompts before the 3.22.0 release fixes NV-9851 ([#13752](https://github.com/novuhq/novu/pull/13752))
- **js:** Inbox shows a failed token sign-in with a retry instead of its empty state fixes NV-9811 ([#13689](https://github.com/novuhq/novu/pull/13689))
- **js:** connect buttons show a failed token sign-in instead of spinning fixes NV-9687 ([#13665](https://github.com/novuhq/novu/pull/13665))
- **js:** call an appearance callback only for the key being resolved fixes NV-9708 ([#13672](https://github.com/novuhq/novu/pull/13672))
- **root:** resolve critical cross-spawn, websocket-driver and high ws vulnerabilities fixes NV-9713 ([#13584](https://github.com/novuhq/novu/pull/13584))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Cursor Agent @cursoragent

## v3.21.1 (2026-11-30)

### 🚀 Features

- **api-service,dashboard,js,react:** name Copilot chats and rename them when the topic changes fixes NV-9655 ([#13515](https://github.com/novuhq/novu/pull/13515))

### 🩹 Fixes

- **js:** apply the session to an Inbox mounted after it resolved fixes NV-9579 ([#13477](https://github.com/novuhq/novu/pull/13477))
- **js:** refresh the subscriber session when its token expires fixes NV-9580 ([#13451](https://github.com/novuhq/novu/pull/13451))
- **js,react:** close leaked Inbox realtime sockets fixes NV-7172 ([#13448](https://github.com/novuhq/novu/pull/13448))

### ❤️ Thank You

- Claude Opus 5.5
- Cursor Agent @cursoragent
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge

## v3.21.0 (2026-11-23)

This was a version bump only for @novu/js to align it with other projects, there were no code changes.

## v3.20.0 (2026-11-16)

### 🚀 Features

- **dashboard:** run the workflow editor Copilot on the agent web-chat channel fixes NV-9137 ([#13010](https://github.com/novuhq/novu/pull/13010))
- **js,react:** inbox micro-interactions and motion fixes NV-8847 ([#12712](https://github.com/novuhq/novu/pull/12712))
- **js,react,nextjs:** improved rendering architecture fixes NV-8839 ([#12591](https://github.com/novuhq/novu/pull/12591))

### 🩹 Fixes

- **root:** fix type errors in five tsup packages and type-check them in build fixes NV-9324 ([#13218](https://github.com/novuhq/novu/pull/13218))
- **js:** keep reopened web chat history in order fixes NV-9052 ([#12898](https://github.com/novuhq/novu/pull/12898))
- **react:** host outlets under the component that owns them fixes NV-8839 ([#12708](https://github.com/novuhq/novu/pull/12708))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Claude Fable 5.1
- Claude Opus 5.5
- Claude Opus 5.5 (1M context)
- Cursor @cursoragent
- George Djabarov @djabarovgeorge
- Paweł Tymczuk @LetItRock

## v3.19.2 (2026-09-07)

### 🚀 Features

- **js:** emit socket disconnect events so consumers can show drops fixes NV-8747 ([#12536](https://github.com/novuhq/novu/pull/12536))
- **js:** add listConversations so clients stop scraping the subscriber JWT fixes NV-8746 ([#12534](https://github.com/novuhq/novu/pull/12534))

### 🩹 Fixes

- **js:** carry sourceMessageId on card parts so sendAction can use the part alone fixes NV-8749 ([#12537](https://github.com/novuhq/novu/pull/12537))
- **js:** type AgentCardPart.card as AgentCardElement fixes NV-8745 ([#12525](https://github.com/novuhq/novu/pull/12525))
- **js:** stop MCP connect cards merging on history runId fixes NV-8752 ([#12521](https://github.com/novuhq/novu/pull/12521))
- **js:** deliver run-error to web chat subscribers fixes NV-8741 ([#12519](https://github.com/novuhq/novu/pull/12519))

### ❤️ Thank You

- Adam Chmara @ChmaraX

## v3.19.1 (2026-08-31)

### 🚀 Features

- **js,react:** lazy-load Agent Chat so Inbox bundles stay isolated fixes NV-8698 ([#12466](https://github.com/novuhq/novu/pull/12466))
- **api-service,js:** persist and deliver custom agent data end-to-end fixes NV-8646 ([#12444](https://github.com/novuhq/novu/pull/12444))
- **react,js:** rebuild useAgentChat on conversation runtime fixes NV-8641 ([#12438](https://github.com/novuhq/novu/pull/12438))
- **js:** improve agent-chat public types and runtime validation fixes NV-8644 ([#12420](https://github.com/novuhq/novu/pull/12420))
- **js:** add agent conversation runtime with immutable snapshots fixes NV-8640 ([#12415](https://github.com/novuhq/novu/pull/12415))
- **api-service,js:** expose Agent Chat tool trust actions fixes NV-8594 ([#12365](https://github.com/novuhq/novu/pull/12365))
- **api-service,js:** deliver Agent Chat card parts and sendAction for button clicks fixes NV-8600 ([#12353](https://github.com/novuhq/novu/pull/12353))
- **dashboard:** add in-dashboard Agent Chat tester for onboarding fixes NV-8590 ([#12338](https://github.com/novuhq/novu/pull/12338))
- **api-service,js:** emit MCP connection events for agent chat fixes NV-8578 ([#12321](https://github.com/novuhq/novu/pull/12321))
- **api-service,js,react:** optional agentHash HMAC gate for web chat fixes NV-8442 ([#12303](https://github.com/novuhq/novu/pull/12303))
- **js,react,api:** wire typing indicator through agent chat fixes NV-8569 ([#12297](https://github.com/novuhq/novu/pull/12297))
- **js,react:** add agent-chat hook callbacks via a store change descriptor fixes NV-8445 ([#12293](https://github.com/novuhq/novu/pull/12293))
- **js,react,api:** wire agent-chat live WS, status, fetchMore, approvals fixes NV-8445 ([#12292](https://github.com/novuhq/novu/pull/12292))

### 🩹 Fixes

- **js,react:** correct agent-chat pagination state and run-error exposure fixes NV-8638 ([#12414](https://github.com/novuhq/novu/pull/12414))
- **agent-chat:** await ingress processing and fix Agent Chat runtime bugs fixes NV-8593 ([#12392](https://github.com/novuhq/novu/pull/12392))
- **api-service,js:** sync 402 on web chat accept when plan limits block fixes NV-8575 ([#12307](https://github.com/novuhq/novu/pull/12307))

### ❤️ Thank You

- Adam Chmara @ChmaraX

## v3.19.0 (2026-08-07)

### 🚀 Features

- **js,react,api:** headless useAgentChat send + open/resume fixes NV-8445 ([#12271](https://github.com/novuhq/novu/pull/12271))

### 🩹 Fixes

- **api-service:** support TelegramConnectButton without agent link fixes NV-8452 ([#12144](https://github.com/novuhq/novu/pull/12144))
- **api-service:** hide tool channel from preference UIs fixes NV-8502 ([#12219](https://github.com/novuhq/novu/pull/12219))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- George Djabarov @djabarovgeorge
- Paweł Tymczuk @LetItRock

## v3.18.2 (2026-08-03)

### 🩹 Fixes

- **js,react:** when web locks not available then dont broadcast messages fixes NV-8425 ([#12170](https://github.com/novuhq/novu/pull/12170))

### ❤️ Thank You

- Paweł Tymczuk @LetItRock

## v3.18.1 (2026-07-23)

### 🚀 Features

- **dashboard,api-service,js,react,framework:** novu copilot agent for slack fixes NV-8316 ([#11973](https://github.com/novuhq/novu/pull/11973))
- **shared:** add Tool channel with PagerDuty, Opsgenie and Webhook providers fixes NV-8284 ([#11923](https://github.com/novuhq/novu/pull/11923))
- **providers:** add Webex Messaging OAuth support fixes NV-8272 ([#11633](https://github.com/novuhq/novu/pull/11633))

### 🩹 Fixes

- **js:** bump socket.io-client to pull patched ws fixes NV-8326 ([#12002](https://github.com/novuhq/novu/pull/12002))

### ❤️ Thank You

- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Paweł Tymczuk @LetItRock
- Rahul Jain

## v3.18.0 (2026-07-08)

### 🚀 Features

- **js, react, api-service:** add Telegram connect button (SDK peer to Slack/MS Teams) ([#11661](https://github.com/novuhq/novu/pull/11661))
- **api-service,js,react:** Telegram subscriber-link SDK + shared linking module fixes NV-8095 ([#11619](https://github.com/novuhq/novu/pull/11619))

### 🩹 Fixes

- **js:** localize de-DE sub-minute inbox timestamps fixes NV-8169 ([#11765](https://github.com/novuhq/novu/pull/11765))
- **js,react:** keep inbox badge counts in sync after mark-as-read fixes NV-7398 ([#11599](https://github.com/novuhq/novu/pull/11599))
- **js:** dedupe notifications by id in cache.unshift ([#10785](https://github.com/novuhq/novu/pull/10785))
- **js:** ensure notification instances in cache after cross-tab sync fixes NV-8092 ([#11617](https://github.com/novuhq/novu/pull/11617))
- **js:** validate in-app redirect URLs in inbox API and client fixes NV-7971 ([#11453](https://github.com/novuhq/novu/pull/11453))

### ❤️ Thank You

- Abhay J Nayak
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge

## v3.17.0 (2026-06-01)

### 🚀 Features

- **nextjs:** fix keyless mode dev env fixes NV-7779 ([#11248](https://github.com/novuhq/novu/pull/11248))
- **shared:** OR/AND filtering for `data` in inbox useNotifications fixes NV-7666 ([#11135](https://github.com/novuhq/novu/pull/11135))
- **js:** add PartySocket hibernation heartbeat fixes NV-7445 ([#10925](https://github.com/novuhq/novu/pull/10925))
- **js,react,api-service:** implement MS Teams connect and link-user components ([#10870](https://github.com/novuhq/novu/pull/10870))

### 🩹 Fixes

- **js:** scope default connectionIdentifier to subscriberId to prevent 409 conflicts ([#10896](https://github.com/novuhq/novu/pull/10896))

### ❤️ Thank You

- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge

## v3.16.0 (2026-04-27)

### 🚀 Features

- **js:** create connect chat channel connections ([#10711](https://github.com/novuhq/novu/pull/10711))

### 🩹 Fixes

- **js:** correct rounding in formatToRelativeTime for relative time display ([#10769](https://github.com/novuhq/novu/pull/10769))
- **js, react:** localize sub-minute relative time in inbox fixes NV-7345 ([#10712](https://github.com/novuhq/novu/pull/10712))

### ❤️ Thank You

- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Paweł Tymczuk @LetItRock

## v3.15.0 (2026-04-13)

### 🚀 Features

- **dashboard,api-service:** novu copilot suggestions on the new chat fixes NV-7321 ([#10542](https://github.com/novuhq/novu/pull/10542))
- **api-service:** CNF inbox tag filters (AND of OR-groups) fixes NV-7090 ([#10466](https://github.com/novuhq/novu/pull/10466))
- **api-service:** implement environment variables management fixes NV-7234 ([#10328](https://github.com/novuhq/novu/pull/10328))

### 🩹 Fixes

- **root:** resolve defu, vite, and @smithy/config-resolver vulnerabilities ([#10573](https://github.com/novuhq/novu/pull/10573))
- **js:** bundle Solid ecosystem deps to prevent React is not defined error ([#10429](https://github.com/novuhq/novu/pull/10429))

### ❤️ Thank You

- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Hammad Khan @hammadxcm
- Paweł Tymczuk @LetItRock

## v3.14.1 (2026-02-27)

### 🚀 Features

- **js, react:** Socket type explicit option ([#10117](https://github.com/novuhq/novu/pull/10117))

### ❤️ Thank You

- Dima Grossman @scopsy

## v3.14.0 (2026-02-12)

### 🚀 Features

- **js, react, api-service:** In-app notifications timeframe filter fixes NV-7045 ([#9873](https://github.com/novuhq/novu/pull/9873))
- **js:** allow passing socket options to the novu js configuration ([#9896](https://github.com/novuhq/novu/pull/9896))

### ❤️ Thank You

- Dima Grossman @scopsy
- Gabriel Pan Gantes @Gabrielpanga

## v3.13.0 (2026-01-28)

### 🚀 Features

- **api-service,js:** ensure backwards compatibility for context prefs fixes NV-7072 ([#9890](https://github.com/novuhq/novu/pull/9890))
- **api-service,js:** context bound topic subscriptions fixes NV-6980 ([#9840](https://github.com/novuhq/novu/pull/9840))

### 🩹 Fixes

- **js:** Inbox requestLock error when not available fixes NV-7033 ([#9844](https://github.com/novuhq/novu/pull/9844))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Dima Grossman @scopsy

## v3.12.0 (2026-01-07)

### 🚀 Features

- **js,react:** Italics formatting support in content fixes NV-7025 ([#9789](https://github.com/novuhq/novu/pull/9789))

### 🩹 Fixes

- **js:** inbox doubled notifications issue fixes NV-7014 ([#9773](https://github.com/novuhq/novu/pull/9773))

### ❤️ Thank You

- Dima Grossman @scopsy
- Paweł Tymczuk @LetItRock

## v3.11.2 (2025-12-24)

### 🚀 Features

- **root:** new npm trusted publisher flow ([#9715](https://github.com/novuhq/novu/pull/9715))
- **api-service:** enhance subscription preference updates to include channel-specific settings fixes NV-6998 ([#9706](https://github.com/novuhq/novu/pull/9706))
- **api-service:** ensure newly added preference workflows appear in subscription component fixes NV-6955 ([#9669](https://github.com/novuhq/novu/pull/9669))
- **js:** allow to subscribe without any preferences fixes NV-6966 ([#9675](https://github.com/novuhq/novu/pull/9675))
- **react,nextjs:** subscription hooks fixes NV-6864 ([#9530](https://github.com/novuhq/novu/pull/9530))
- **js,react,nextjs:** subscription button and preferences standalone components fixes NV-6909 ([#9527](https://github.com/novuhq/novu/pull/9527))
- **js,react,nextjs:** subscription component fixes NV-6863 ([#9512](https://github.com/novuhq/novu/pull/9512))
- **js:** subscriptions module fixes NV-6862 ([#9462](https://github.com/novuhq/novu/pull/9462))

### 🩹 Fixes

- **root:** use latest npm to able to use npm trusted publishing ([#9716](https://github.com/novuhq/novu/pull/9716))
- **react:** fix useNotifications hook realtime behaviour fixes NV-6992 ([#9690](https://github.com/novuhq/novu/pull/9690))
- **js:** undefined access when severity is not provided ([#9663](https://github.com/novuhq/novu/pull/9663))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- George Djabarov @djabarovgeorge
- Himanshu Garg @merrcury
- Paweł Tymczuk @LetItRock

## v3.11.0 (2025-10-27)

### 🚀 Features

- **js,react,api:** context HMAC & Inbox dynamic session change fixes NV-6793 ([#9365](https://github.com/novuhq/novu/pull/9365))
- **js,react:** context-aware inbox session fixes NV-6789 ([#9344](https://github.com/novuhq/novu/pull/9344))

### 🩹 Fixes

- **js:** notification count display for 99+ fixes NV-6786 ([#9402](https://github.com/novuhq/novu/pull/9402))
- **js:** correct TypeScript types for notification.delete.pending event ([#9325](https://github.com/novuhq/novu/pull/9325))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Dima Grossman @scopsy
- DipakHalkude @DipakHalkude

## v3.10.1 (2025-09-22)

### 🩹 Fixes

- **js, react:** fix created at date issue ([8af3afee3d](https://github.com/novuhq/novu/commit/8af3afee3d))

### ❤️ Thank You

- Dima Grossman @scopsy

## v3.10.0 (2025-09-22)

### 🚀 Features

- **react, js:** Add preferenceSort support to preferences UI fixes NV-6608 ([#9109](https://github.com/novuhq/novu/pull/9109))
- **dashboard:** allow updating subscribers schedule fixes NV-6617 ([#9118](https://github.com/novuhq/novu/pull/9118))
- **react,js:** default schedule and useSchedule hook fixes NV-6616 ([#9110](https://github.com/novuhq/novu/pull/9110))
- **js:** inbox subscribers schedule fixes NV-6616 ([#9103](https://github.com/novuhq/novu/pull/9103))
- **js, api-service, react:** add permanent delete option for notifications fixes NV-6613 ([#9095](https://github.com/novuhq/novu/pull/9095))
- **js:** schedule sub module fixes NV-6615 ([#9080](https://github.com/novuhq/novu/pull/9080))

### 🩹 Fixes

- **api-service,dashboard,worker:** subscriber schedule bug bashing fixes fixes NV-6691 ([#9167](https://github.com/novuhq/novu/pull/9167))

### ❤️ Thank You

- Dima Grossman @scopsy
- Paweł Tymczuk @LetItRock

## v3.9.3 (2025-09-03)

### 🩹 Fixes

- **js,react:** Fix ui shift for dropdown popover position fixes NV-6493 ([#9057](https://github.com/novuhq/novu/pull/9057))

### ❤️ Thank You

- Dima Grossman @scopsy

## v3.9.2 (2025-09-03)

### 🚀 Features

- **js,react,api-service:** inbox allow filtering preferences by workflow criticality fixes NV-6577 ([#9011](https://github.com/novuhq/novu/pull/9011))

### 🩹 Fixes

- **js:** correct archiveAllRead endpoint URL to match server implementation fixes NV-6612 ([#9052](https://github.com/novuhq/novu/pull/9052))
- **js,react:** re-export types for the react-native package; fix partysocket event target polyfill fixes NV-6448 ([#9036](https://github.com/novuhq/novu/pull/9036))
- **react-native:** expo unable to resolve novu internal module fixes NV-6485 ([#8965](https://github.com/novuhq/novu/pull/8965))

### ❤️ Thank You

- Dima Grossman
- Paweł Tymczuk @LetItRock

## v3.9.1 (2025-08-27)

### 🚀 Features

- **js,react,nextjs:** inbox appearance keys as a callback with the context prop fixes NV-6447 ([#8983](https://github.com/novuhq/novu/pull/8983))
- **js,react:** inbox render props for avatar, default and custom actions fixes NV-6535 ([#8977](https://github.com/novuhq/novu/pull/8977))
- **dashboard:** edited the product onboarding fixes MRK-1000 ([#8945](https://github.com/novuhq/novu/pull/8945))
- **js:** auto-load new notifications on first inbox open fixes NV-5976 ([#8935](https://github.com/novuhq/novu/pull/8935))
- **js,react,api-service,ws:** support severity in inbox components and hooks fixes NV-6470 ([#8913](https://github.com/novuhq/novu/pull/8913))
- **js:** severity support in js sdk fixes NV-6469 ([#8884](https://github.com/novuhq/novu/pull/8884))

### 🩹 Fixes

- **js:** unread dot indicator layout shift fixes NV-6461 ([#8943](https://github.com/novuhq/novu/pull/8943))
- **js:** new notification count in banner with multiple tabs fixes NV-6514 ([#8934](https://github.com/novuhq/novu/pull/8934))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Emil Pearce @iampearceman
- Paweł Tymczuk @LetItRock

## v3.8.1 (2025-08-13)

### 🚀 Features

- **api,js:** add tx id to inbox notification fixes NV-6457 ([#8907](https://github.com/novuhq/novu/pull/8907))
- **js,react:** useNotifications hook realtime updates fixes NV-5502 ([#8892](https://github.com/novuhq/novu/pull/8892))

### 🩹 Fixes

- **root:** nx release publish issue for syntax error fixes NV-6506 ([#8922](https://github.com/novuhq/novu/pull/8922))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Himanshu Garg @merrcury

## v3.7.0 (2025-07-22)

### 🚀 Features

- **react,js,api-service:** Add seen status and behaviour to inbox component fixes NV-6179 ([#8704](https://github.com/novuhq/novu/pull/8704))
- **worker,js,react:** subscriber timezone aware delivery fixes NV-6239 ([#8674](https://github.com/novuhq/novu/pull/8674))
- **worker,js:** Durable workers socket management ([#8578](https://github.com/novuhq/novu/pull/8578))
- **react,js,nextjs,react-native:** create new inbox session on subscriber change ([#8417](https://github.com/novuhq/novu/pull/8417))
- **inbox:** backwards compatible inbox keyless ([b6b42a9f43](https://github.com/novuhq/novu/commit/b6b42a9f43))
- **root:** create keyless environment ([#8276](https://github.com/novuhq/novu/pull/8276))
- **api-service:** add data attribute filtering for inbox notifications ([#8338](https://github.com/novuhq/novu/pull/8338))

### 🩹 Fixes

- **root:** bring back eslint and web app build ([#8505](https://github.com/novuhq/novu/pull/8505))
- **js:** increase bottom padding for inbox preferences to prevent footer gradient clickability issues NV-6005 ([#8428](https://github.com/novuhq/novu/pull/8428))
- version bump react packages ([62ff7ee154](https://github.com/novuhq/novu/commit/62ff7ee154))
- **inbox:** change redirect urls for keyless ([d663dfa5bc](https://github.com/novuhq/novu/commit/d663dfa5bc))
- novu react rc 4 release ([b737df7335](https://github.com/novuhq/novu/commit/b737df7335))

### ❤️ Thank You

- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Paweł Tymczuk @LetItRock

## v3.4.0 (2025-05-16)

### 🚀 Features

- **js,react:** inbox preference grouping ([#8310](https://github.com/novuhq/novu/pull/8310))
- **js,react:** inbox and styles under the shadow root ([#8262](https://github.com/novuhq/novu/pull/8262))
- **js:** override icon set for inbox component ([#8293](https://github.com/novuhq/novu/pull/8293))
- **js:** headless bulk update preferences ([#8296](https://github.com/novuhq/novu/pull/8296))

### ❤️ Thank You

- Dima Grossman @scopsy
- Paweł Tymczuk @LetItRock

# v3.3.1 (2025-05-07)

### 🩹 Fixes

- **js:** inbox datepicker dark theme enhancements ([#8260](https://github.com/novuhq/novu/pull/8260))

### ❤️ Thank You

- Adam Chmara @ChmaraX

## v3.3.0 (2025-05-07)

### 🚀 Features

- **js,dashboard:** inbox snooze improvements ([#8251](https://github.com/novuhq/novu/pull/8251))
- **js,api,dashboard:** snooze inbox functionality ([#8228](https://github.com/novuhq/novu/pull/8228))
- **js,react:** add snooze functionality ([#8230](https://github.com/novuhq/novu/pull/8230))
- **repo:** Polish changelogs for packages ([a932bd38e4](https://github.com/novuhq/novu/commit/a932bd38e4))

### 🩹 Fixes

- **js:** Fix appearance elements access bug ([#8213](https://github.com/novuhq/novu/pull/8213))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- George Desipris @desiprisg
- Paweł Tymczuk @LetItRock

## v3.2.0 (2025-04-30)

### 🚀 Features

- **react:** upsert firstName, lastName, and email on session init ([#8142](https://github.com/novuhq/novu/pull/8142))

### ❤️ Thank You

- George Djabarov @djabarovgeorge

## v3.1.0 (2025-04-11)

### 🚀 Features

- **js:** Include CSS in bundle ([#8105](https://github.com/novuhq/novu/pull/8105))

### 🩹 Fixes

- **js,react,nextjs:** Named type exports ([#8084](https://github.com/novuhq/novu/pull/8084))
- **js:** Fix event triggering ([#8102](https://github.com/novuhq/novu/pull/8102))
- **js:** inbox align dropdown icons and labels ([4ceed203f3](https://github.com/novuhq/novu/commit/4ceed203f3))
- **headless:** update Preferences.tsx ([#7928](https://github.com/novuhq/novu/pull/7928))

### ❤️ Thank You

- George Desipris @desiprisg

## v3.0.3 (2025-03-31)

### 🚀 Features

- **root:** add no only github action ([#7692](https://github.com/novuhq/novu/pull/7692))

### 🩹 Fixes

- **api-service:** Remove lock from cached entity 2nd try ([#7979](https://github.com/novuhq/novu/pull/7979))
- **root:** simplify service dependencies in docker-compose.yml ([#7993](https://github.com/novuhq/novu/pull/7993))
- **root:** Stop updating lock-file when releasing new packages ([2107336ae2](https://github.com/novuhq/novu/commit/2107336ae2))
- **api-service:** remove-lock-from-cached-entity ([#7923](https://github.com/novuhq/novu/pull/7923))
- **root:** add NEW_RELIC_ENABLED to docker community ([#7943](https://github.com/novuhq/novu/pull/7943))
- **root:** remove healthcheck option in docker-compose.yml ([#7929](https://github.com/novuhq/novu/pull/7929))
- **js:** inbox align dropdown icons and labels ([4ceed203f3](https://github.com/novuhq/novu/commit/4ceed203f3))
- **headless:** update Preferences.tsx ([#7928](https://github.com/novuhq/novu/pull/7928))
- **api-service:** Remove redlock ([#7845](https://github.com/novuhq/novu/pull/7845))
- **js:** Stop appending / to all fetch requests ([#7922](https://github.com/novuhq/novu/pull/7922))
- **js:** inbox calculation for the cta unread count when multiple tabs ([#7907](https://github.com/novuhq/novu/pull/7907))
- **js:** Fix count context filter ([#7905](https://github.com/novuhq/novu/pull/7905))
- **js:** Fix body color of default notification ([#7904](https://github.com/novuhq/novu/pull/7904))
- **js:** preferences collapsible state ([#7902](https://github.com/novuhq/novu/pull/7902))
- **js:** Fix hidden global preferences ([#7901](https://github.com/novuhq/novu/pull/7901))
- **js:** Generate line heights and adjust actions position ([#7895](https://github.com/novuhq/novu/pull/7895))
- **js:** fix the bell unread dot ([#7887](https://github.com/novuhq/novu/pull/7887))
- **js:** Removing tailwind base styles as they are already under .novu ([#7884](https://github.com/novuhq/novu/pull/7884))
- **js:** Fix infinite scroll behaviour ([#7888](https://github.com/novuhq/novu/pull/7888))
- **js:** Align pref header, hide preferences with 0 channels ([#7878](https://github.com/novuhq/novu/pull/7878))
- **api-service:** fix idices not created in mongo-test ([#7857](https://github.com/novuhq/novu/pull/7857))
- **js:** Fix deprecated JSDoc annotation ([#7873](https://github.com/novuhq/novu/pull/7873))
- **root:** unhandled promise reject and undefined ff kind ([#7732](https://github.com/novuhq/novu/pull/7732))
- **api-service:** remove only on e2e ([#7691](https://github.com/novuhq/novu/pull/7691))

### ❤️ Thank You

- Aaron Ritter @Aaron-Ritter
- Biswajeet Das @BiswaViraj
- GalTidhar @tatarco
- George Desipris @desiprisg
- George Djabarov @djabarovgeorge
- Himanshu Garg @merrcury
- Ikko Eltociear Ashimine
- Pawan Jain
- Paweł
- Paweł Tymczuk @LetItRock
- Sokratis Vidros @SokratisVidros

## 3.0.1 (2025-03-24)

### 🚀 Features

- **js:** create channel per env subscriber ([#7939](https://github.com/novuhq/novu/pull/7939))
- **js,api-service:** inbox dev mode footer ([#7937](https://github.com/novuhq/novu/pull/7937))

### 🩹 Fixes

- **js:** inbox align dropdown icons and labels ([4ceed203f](https://github.com/novuhq/novu/commit/4ceed203f))

### ❤️ Thank You

- Aaron Ritter @Aaron-Ritter
- GalTidhar @tatarco
- George Djabarov @djabarovgeorge
- Pawan Jain
- Paweł
- Paweł Tymczuk @LetItRock
- Sokratis Vidros @SokratisVidros

# 3.0.0 (2025-03-17)

### 🚀 Features

- **js,react:** inbox subject, body render props ([#7886](https://github.com/novuhq/novu/pull/7886))
- **js:** better control over socket connection ([#7865](https://github.com/novuhq/novu/pull/7865))
- **js:** Inbox retheme improvements ([#7867](https://github.com/novuhq/novu/pull/7867))
- **js:** Inbox retheme ([#7759](https://github.com/novuhq/novu/pull/7759))

### 🩹 Fixes

- **headless:** update Preferences.tsx ([#7928](https://github.com/novuhq/novu/pull/7928))
- **js:** Stop appending / to all fetch requests ([#7922](https://github.com/novuhq/novu/pull/7922))
- **js:** inbox calculation for the cta unread count when multiple tabs ([#7907](https://github.com/novuhq/novu/pull/7907))
- **js:** Fix count context filter ([#7905](https://github.com/novuhq/novu/pull/7905))
- **js:** Fix body color of default notification ([#7904](https://github.com/novuhq/novu/pull/7904))
- **js:** preferences collapsible state ([#7902](https://github.com/novuhq/novu/pull/7902))
- **js:** Fix hidden global preferences ([#7901](https://github.com/novuhq/novu/pull/7901))
- **js:** Generate line heights and adjust actions position ([#7895](https://github.com/novuhq/novu/pull/7895))
- **js:** fix the bell unread dot ([#7887](https://github.com/novuhq/novu/pull/7887))
- **js:** Removing tailwind base styles as they are already under .novu ([#7884](https://github.com/novuhq/novu/pull/7884))
- **js:** Fix infinite scroll behaviour ([#7888](https://github.com/novuhq/novu/pull/7888))
- **js:** Align pref header, hide preferences with 0 channels ([#7878](https://github.com/novuhq/novu/pull/7878))
- **js:** Fix deprecated JSDoc annotation ([#7873](https://github.com/novuhq/novu/pull/7873))

### ❤️ Thank You

- GalTidhar @tatarco
- George Desipris @desiprisg
- Ikko Eltociear Ashimine
- Paweł Tymczuk @LetItRock
- Sokratis Vidros @SokratisVidros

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

- **js:** add powered by link ([#7680](https://github.com/novuhq/novu/pull/7680))
- Update README.md ([bb63172dd](https://github.com/novuhq/novu/commit/bb63172dd))
- **readme:** Update README.md ([955cbeab0](https://github.com/novuhq/novu/commit/955cbeab0))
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

- **dashboard,js:** Fix line breaks being ignored ([#7675](https://github.com/novuhq/novu/pull/7675))
- **js:** Await read action in Inbox ([#7653](https://github.com/novuhq/novu/pull/7653))
- **api:** duplicated subscribers created due to race condition ([#7646](https://github.com/novuhq/novu/pull/7646))
- **api-service:** add missing environment variable ([#7553](https://github.com/novuhq/novu/pull/7553))
- **api:** Fix failing API e2e tests ([78c385ec7](https://github.com/novuhq/novu/commit/78c385ec7))
- **api-service:** E2E improvements ([#7461](https://github.com/novuhq/novu/pull/7461))
- **novu:** automatically create indexes on startup ([#7431](https://github.com/novuhq/novu/pull/7431))
- **js:** Inbox DX fixes ([#7396](https://github.com/novuhq/novu/pull/7396))
- **api:** @novu/api -> @novu/api-service ([#7348](https://github.com/novuhq/novu/pull/7348))
- **js:** add missing on click event for dropdown tabs ([#7342](https://github.com/novuhq/novu/pull/7342))
- **js:** Remove @novu/shared dependency" ([#7206](https://github.com/novuhq/novu/pull/7206))
- **js:** Remove @novu/shared dependency ([#6906](https://github.com/novuhq/novu/pull/6906))

### ❤️ Thank You

- Aminul Islam @AminulBD
- Dima Grossman @scopsy
- GalTidhar @tatarco
- George Desipris @desiprisg
- George Djabarov @djabarovgeorge
- Lucky @L-U-C-K-Y
- Pasha
- Pawan Jain
- Paweł Tymczuk @LetItRock
- Sokratis Vidros @SokratisVidros

## 2.6.4 (2024-12-24)

### 🩹 Fixes

- **js:** add missing on click event for dropdown tabs ([#7342](https://github.com/novuhq/novu/pull/7342))
- **js:** Remove @novu/shared dependency" ([#7206](https://github.com/novuhq/novu/pull/7206))
- **js:** Remove @novu/shared dependency ([#6906](https://github.com/novuhq/novu/pull/6906))

### ❤️ Thank You

- Dima Grossman @scopsy
- GalTidhar @tatarco
- George Desipris @desiprisg
- George Djabarov @djabarovgeorge
- Pasha
- Pawan Jain
- Sokratis Vidros @SokratisVidros

## 2.6.3 (2024-11-26)

### 🚀 Features

- **dashboard:** Add test inbox for full E2E test journey ([#7117](https://github.com/novuhq/novu/pull/7117))
- **js:** Popover props ([#7112](https://github.com/novuhq/novu/pull/7112))
- **dashboard:** Codemirror liquid filter support ([#7122](https://github.com/novuhq/novu/pull/7122))
- **root:** add support chat app ID to environment variables in d… ([#7120](https://github.com/novuhq/novu/pull/7120))
- **root:** Add base Dockerfile for GHCR with Node.js and dependencies ([#7100](https://github.com/novuhq/novu/pull/7100))

### 🩹 Fixes

- **js:** Truncate workflow name and center empty notifications text ([#7123](https://github.com/novuhq/novu/pull/7123))
- **api:** Migrate subscriber global preferences before workflow preferences ([#7118](https://github.com/novuhq/novu/pull/7118))
- **api, dal, framework:** fix the uneven and unused dependencies ([#7103](https://github.com/novuhq/novu/pull/7103))

### 🧱 Updated Dependencies

- Updated @novu/client to 2.0.3

### ❤️ Thank You

- Biswajeet Das @BiswaViraj
- George Desipris @desiprisg
- Himanshu Garg @merrcury
- Richard Fontein @rifont

## 2.0.2 (2024-11-19)

### 🚀 Features

- **api:** Delete subscriber channel preference when updating global channel ([#6767](https://github.com/novuhq/novu/pull/6767))
- **framework:** CJS/ESM for framework ([#6707](https://github.com/novuhq/novu/pull/6707))
- **js:** Com 208 improve the dx of the novu on function to return the cleanup ([#6650](https://github.com/novuhq/novu/pull/6650))
- **js:** update icons and add backdrop-filter ([#6629](https://github.com/novuhq/novu/pull/6629))
- **js, react, shared:** user agents ([#6626](https://github.com/novuhq/novu/pull/6626))
- **js:** Com 229 update the in app preview component in the web app to ([#6600](https://github.com/novuhq/novu/pull/6600))
- **api, js, react:** Com 244 hide critical workflow preferences from inbox ([#6574](https://github.com/novuhq/novu/pull/6574))
- **js:** html comment powered by novu ([#6588](https://github.com/novuhq/novu/pull/6588))
- **js,react:** Export InboxContent component ([#6531](https://github.com/novuhq/novu/pull/6531))
- **js:** custom scrollbars ([#6560](https://github.com/novuhq/novu/pull/6560))
- **js,react:** Expose dark theme ([#6530](https://github.com/novuhq/novu/pull/6530))
- **js:** make tooltip smaller ([#6539](https://github.com/novuhq/novu/pull/6539))
- **js,react:** inbox allow filtering preferences by tags ([#6519](https://github.com/novuhq/novu/pull/6519))
- **js:** Add colorShadow variable to appearance ([#6526](https://github.com/novuhq/novu/pull/6526))
- **js:** Popover and collapse animations ([#6506](https://github.com/novuhq/novu/pull/6506))
- **js:** hide branding ([#6513](https://github.com/novuhq/novu/pull/6513))
- **api:** add option to remove Novu branding in the inbox ([#6498](https://github.com/novuhq/novu/pull/6498))
- **js:** Fix events sharing by replacing singleton with DI ([#6454](https://github.com/novuhq/novu/pull/6454))
- **js:** Allow markdown bold syntax for default notification ([#6495](https://github.com/novuhq/novu/pull/6495))
- **js:** hide properties from instances ([#6496](https://github.com/novuhq/novu/pull/6496))
- **react:** Introduce hooks ([#6419](https://github.com/novuhq/novu/pull/6419))
- **js,react:** inbox preferences cache ([#6400](https://github.com/novuhq/novu/pull/6400))
- **framework:** cta support with target ([#6394](https://github.com/novuhq/novu/pull/6394))
- **js:** Revise localization keys DX ([#6380](https://github.com/novuhq/novu/pull/6380))
- **js:** Dynamic localization keys and data-localization attribute ([#6383](https://github.com/novuhq/novu/pull/6383))
- **framework,js:** expose the data property on the in-app step and notification object ([#6391](https://github.com/novuhq/novu/pull/6391))
- **js:** Pixel perfect implementation ([#6360](https://github.com/novuhq/novu/pull/6360))
- **js:** Improve perceived loading state ([#6379](https://github.com/novuhq/novu/pull/6379))
- **js:** Com 159 disable updating preferences for critical worklows ([#6347](https://github.com/novuhq/novu/pull/6347))
- **js:** Include headers and tabs in separate components ([#6323](https://github.com/novuhq/novu/pull/6323))
- **js:** Use render props universally with a single argument ([#6341](https://github.com/novuhq/novu/pull/6341))
- **js:** Recalculate notification date each minute ([#6320](https://github.com/novuhq/novu/pull/6320))
- **js:** Add a bell emoji as separator for targetable classes ([#6297](https://github.com/novuhq/novu/pull/6297))
- **js:** inbox load css with the link element in header ([#6269](https://github.com/novuhq/novu/pull/6269))
- **react:** readme ([#6272](https://github.com/novuhq/novu/pull/6272))
- **js:** Com 123 implement the new notifications cta handler ([#6267](https://github.com/novuhq/novu/pull/6267))
- **js:** New notifications notice ([#6223](https://github.com/novuhq/novu/pull/6223))
- **js:** date formatting and absolute actions ([#6257](https://github.com/novuhq/novu/pull/6257))
- **js:** inbox sdk manage pagination state in cache ([#6206](https://github.com/novuhq/novu/pull/6206))
- **react:** Com 40 create the novureact package ([#6167](https://github.com/novuhq/novu/pull/6167))
- **js:** Com 111 refactor naming settings to preferences ([#6183](https://github.com/novuhq/novu/pull/6183))
- **js:** inbox tabs ([#6149](https://github.com/novuhq/novu/pull/6149))
- **js:** Introduce a Tooltip primitive ([#6189](https://github.com/novuhq/novu/pull/6189))
- **js:** inbox support multiple counts for the provided filters ([#6159](https://github.com/novuhq/novu/pull/6159))
- **js:** Default notification component ([#6163](https://github.com/novuhq/novu/pull/6163))
- **js:** Com 95 add preferences method to sdk and UI ([#6117](https://github.com/novuhq/novu/pull/6117))
- **js:** Improve style() functionality ([#6170](https://github.com/novuhq/novu/pull/6170))
- **js:** Implement the renderNotification prop ([#6125](https://github.com/novuhq/novu/pull/6125))
- **js:** inbox - single websocket connection across tabs ([#6099](https://github.com/novuhq/novu/pull/6099))
- **js:** Notification list ([#6002](https://github.com/novuhq/novu/pull/6002))
- **js:** Com 82 implement filters on sdk ([#6060](https://github.com/novuhq/novu/pull/6060))
- **js:** Button variants, asChild on Popover ([#6057](https://github.com/novuhq/novu/pull/6057))
- **js:** Auto apply generic appearance keys via style() ([#6041](https://github.com/novuhq/novu/pull/6041))
- **root:** Fix JS build and introduce playground applications ([#5988](https://github.com/novuhq/novu/pull/5988))
- **js:** Enforce appearance keys ([#5984](https://github.com/novuhq/novu/pull/5984))
- **js:** Create component renderer ([#5953](https://github.com/novuhq/novu/pull/5953))
- **js:** Introduce baseTheme prop and theme merging ([#5851](https://github.com/novuhq/novu/pull/5851))
- **js:** Flatten localization prop type ([#5858](https://github.com/novuhq/novu/pull/5858))
- **js:** Localization infra ([#5822](https://github.com/novuhq/novu/pull/5822))
- **js:** Scope variables under class of id ([#5820](https://github.com/novuhq/novu/pull/5820))
- **js:** Introduce UI ([#5746](https://github.com/novuhq/novu/pull/5746))
- **api:** inbox - the new get notifications endpoint ([#5792](https://github.com/novuhq/novu/pull/5792))
- **api:** the new inbox controller ([#5735](https://github.com/novuhq/novu/pull/5735))
- **js:** handling the web socket connection and events ([#5704](https://github.com/novuhq/novu/pull/5704))
- **js:** js sdk preferences ([#5701](https://github.com/novuhq/novu/pull/5701))
- **js:** js sdk feeds module ([#5688](https://github.com/novuhq/novu/pull/5688))
- **js:** lazy session initialization and interface fixes ([#5665](https://github.com/novuhq/novu/pull/5665))
- **js:** the base js sdk package scaffolding ([#5654](https://github.com/novuhq/novu/pull/5654))

### 🩹 Fixes

- **js:** build types ([#6732](https://github.com/novuhq/novu/pull/6732))
- **js:** Bypass cache during novu.notifications.list() ([#6690](https://github.com/novuhq/novu/pull/6690))
- **js:** Stabilize JS build process ([#6695](https://github.com/novuhq/novu/pull/6695))
- **js:** incorrect date ([#6641](https://github.com/novuhq/novu/pull/6641))
- **js:** Com 246 the notification mark as actions appears to be under the text content ([#6593](https://github.com/novuhq/novu/pull/6593))
- **root:** Build only public packages during preview deployments ([#6590](https://github.com/novuhq/novu/pull/6590))
- **js:** not allowed cursor when disabled ([#6565](https://github.com/novuhq/novu/pull/6565))
- **js:** add elements from basetheme ([#6558](https://github.com/novuhq/novu/pull/6558))
- **js:** css where ([#6550](https://github.com/novuhq/novu/pull/6550))
- **js:** preference row ([#6545](https://github.com/novuhq/novu/pull/6545))
- **js:** icon alignment ([#6538](https://github.com/novuhq/novu/pull/6538))
- **js:** Com 234 improve spacing for time and subject text in notifications ([#6534](https://github.com/novuhq/novu/pull/6534))
- **js:** add mising () ([#6524](https://github.com/novuhq/novu/pull/6524))
- **js:** Com 228 fix state persistence issue for global workflow preferences ([#6509](https://github.com/novuhq/novu/pull/6509))
- **js:** Fix notification skeleton padding and action wrap ([#6481](https://github.com/novuhq/novu/pull/6481))
- **js:** Don't render subject as bold ([#6505](https://github.com/novuhq/novu/pull/6505))
- **js:** fixed the optimistic update value for the complete and revert actions ([#6473](https://github.com/novuhq/novu/pull/6473))
- **js,react:** inbox support custom navigate function for the relative redirect urls ([#6444](https://github.com/novuhq/novu/pull/6444))
- **js:** Fix action blinking on default notification ([#6448](https://github.com/novuhq/novu/pull/6448))
- **js:** show the new messages pill when there are more than x notifications ([#6395](https://github.com/novuhq/novu/pull/6395))
- **js:** inbox notifications component gets remounting when render notification prop changes ([#6429](https://github.com/novuhq/novu/pull/6429))
- **api,js:** inbox api send workflow identifier ([#6402](https://github.com/novuhq/novu/pull/6402))
- **js,react:** inbox custom bell unread count not updating ([#6362](https://github.com/novuhq/novu/pull/6362))
- **js:** Add a minimum height to notification list ([#6298](https://github.com/novuhq/novu/pull/6298))
- **js:** call counts if tabs exists ([#6287](https://github.com/novuhq/novu/pull/6287))
- **js:** show loading when changing filters ([#6277](https://github.com/novuhq/novu/pull/6277))
- **js:** button padding and preferences response ([#6274](https://github.com/novuhq/novu/pull/6274))
- **js:** Set inbox width top level ([#6194](https://github.com/novuhq/novu/pull/6194))
- **js:** Fix checkmark for selected value and localize text ([#6104](https://github.com/novuhq/novu/pull/6104))
- **js:** Scope inbox notification status context ([#6080](https://github.com/novuhq/novu/pull/6080))
- **js:** Fix build types ([#6064](https://github.com/novuhq/novu/pull/6064))
- **js:** Popover focus trap and dismissal ([#6049](https://github.com/novuhq/novu/pull/6049))
- **js:** Fix portal default props ([#6000](https://github.com/novuhq/novu/pull/6000))
- **js:** Export NovuUI from ui directory only ([#5998](https://github.com/novuhq/novu/pull/5998))
- **js:** Use key prefix instead of id for alpha shades ([#5890](https://github.com/novuhq/novu/pull/5890))

### ❤️ Thank You

- Adam Chmara
- Biswajeet Das @BiswaViraj
- George Desipris @desiprisg
- Paweł Tymczuk @LetItRock
- Richard Fontein @rifont
- Sokratis Vidros @SokratisVidros
