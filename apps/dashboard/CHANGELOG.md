## v3.23.0 (2026-12-28)

### 🚀 Features

- **dashboard,api-service,js,shared,dal:** show the real Inbox with the app's theme in the setup preview ([#13951](https://github.com/novuhq/novu/pull/13951))
- **dashboard,novu,shared:** add the browser screens of the agent setup sign-in fixes NV-9918 ([#13940](https://github.com/novuhq/novu/pull/13940))
- **api-service,framework,dashboard,shared:** forward Slack channel messages to onPlatformEvent and start conversations with ctx.subscribe() fixes NV-10044 ([#13942](https://github.com/novuhq/novu/pull/13942))
- **api-service,dashboard,shared:** send Mixpanel events for the onboarding 3.0 activation funnel fixes NV-9919 ([#13913](https://github.com/novuhq/novu/pull/13913))
- **api-service,dashboard:** mask subscriber credentials in the channel connections and endpoints API fixes NV-9604 ([#13812](https://github.com/novuhq/novu/pull/13812))
- **dashboard,api-service:** the welcome page is a Get started screen after the first notification fixes NV-9917 ([#13906](https://github.com/novuhq/novu/pull/13906))
- **api-service,dal,dashboard,shared:** the Audit logs table pages, scrolls and counts like the other tables fixes NV-10003 ([#13900](https://github.com/novuhq/novu/pull/13900))
- **dashboard:** the conversational agents path opens the connect onboarding and shows a coding agent tip fixes NV-9916 ([#13898](https://github.com/novuhq/novu/pull/13898))
- **api-service,application-generic,dashboard,shared:** the audit log records workflow preference and step resolver changes as workflow.* events fixes NV-9998 ([#13897](https://github.com/novuhq/novu/pull/13897))
- **dashboard:** the onboarding has a manual setup path with a framework picker, install command and Inbox code fixes NV-9915 ([#13883](https://github.com/novuhq/novu/pull/13883))
- **dashboard,shared:** the audit log records plan and usage limit changes as organization.* events fixes NV-9997 ([#13893](https://github.com/novuhq/novu/pull/13893))
- **api-service,dashboard,shared:** the audit log records agent MCP server and integration changes as agent.* events fixes NV-9996 ([#13892](https://github.com/novuhq/novu/pull/13892))
- **dashboard:** the agent setup sends the first notification and shows its delivery fixes NV-9914 ([#13875](https://github.com/novuhq/novu/pull/13875))
- **dashboard:** the agent setup screen shows a stalled state after 2 minutes without an agent report fixes NV-9913 ([#13874](https://github.com/novuhq/novu/pull/13874))
- **dashboard:** live progress on the agent setup screen with the agent's steps and workflows fixes NV-9912 ([#13867](https://github.com/novuhq/novu/pull/13867))
- **dashboard:** agent setup screen with the setup prompt, Copy prompt and Open in agent fixes NV-9911 ([#13866](https://github.com/novuhq/novu/pull/13866))
- **dashboard:** the audit log gets a Refresh button fixes NV-9870 ([#13865](https://github.com/novuhq/novu/pull/13865))
- **dashboard:** the audit log drawer's details filter the log fixes NV-9874 ([#13858](https://github.com/novuhq/novu/pull/13858))
- **api-service,dashboard,shared:** the audit log strikes out deleted resources and people who left fixes NV-9873 ([#13832](https://github.com/novuhq/novu/pull/13832))
- **api-service,worker,dashboard,shared:** set sensitive values to [filtered] once delivery is done with them fixes NV-9894 ([#13802](https://github.com/novuhq/novu/pull/13802))
- **api-service,dashboard,application-generic,shared:** hide customer data from Authors and Viewers fixes NV-9893 ([#13810](https://github.com/novuhq/novu/pull/13810))
- **api-service,dal,dashboard:** the audit log's Environment filter has an Organization choice fixes NV-9884 ([#13830](https://github.com/novuhq/novu/pull/13830))
- **api-service,dashboard,shared:** the audit log Event filter picks a whole group of events fixes NV-9862 ([#13828](https://github.com/novuhq/novu/pull/13828))
- **api-service,dashboard,dal,shared:** the audit log list loads row summaries and the drawer loads the changes fixes NV-9926 ([#13799](https://github.com/novuhq/novu/pull/13799))
- **api-service,dashboard,shared:** Vercel links, unlinks and disconnects are separate audit actions fixes NV-9887 ([#13794](https://github.com/novuhq/novu/pull/13794))
- **dashboard:** add the agent setup onboarding sign-up screens behind a flag fixes NV-9910 ([#13774](https://github.com/novuhq/novu/pull/13774))
- **api-service,dashboard,shared:** add Data privacy settings, sensitive fields and server-side Resend fixes NV-9891 ([#13778](https://github.com/novuhq/novu/pull/13778))
- **dashboard,shared:** add the agent setup onboarding feature flag fixes NV-9907 ([#13762](https://github.com/novuhq/novu/pull/13762))

### 🩹 Fixes

- **worker,api-service,dashboard:** keep sensitive values out of the step logs that quote them fixes NV-10020 ([#13948](https://github.com/novuhq/novu/pull/13948))
- **dashboard:** name icon-only buttons from their tooltip fixes NV-10032 ([#13953](https://github.com/novuhq/novu/pull/13953))
- **providers,api-service,application-generic,dashboard,docs:** keep tool webhook secrets on the saved url and limit who sets one in Production fixes NV-10046 ([#13944](https://github.com/novuhq/novu/pull/13944))
- **dashboard:** leave the sign-in page after sign-in instead of staying blank fixes NV-10049 ([#13947](https://github.com/novuhq/novu/pull/13947))
- **api-service,dashboard,application-generic:** only Owners and Admins control bridge URLs and integrations in Production fixes NV-10028 ([#13918](https://github.com/novuhq/novu/pull/13918))
- **dashboard:** the Connect your agent step of the onboarding matches the design fixes NV-10030 ([#13916](https://github.com/novuhq/novu/pull/13916))
- **dashboard:** the info icon in the workflow sidebar's setup rows lines up with the title fixes NV-10007 ([#13905](https://github.com/novuhq/novu/pull/13905))
- **api-service,dashboard:** Audit logs fit the window, name every changed field and log created translations fixes NV-10004, fixes NV-10006 ([#13901](https://github.com/novuhq/novu/pull/13901))
- **root:** resolve high es-toolkit and axios, moderate sanitize-html vulnerabilities fixes NV-10005 ([#13903](https://github.com/novuhq/novu/pull/13903))
- **api-service,dashboard:** Copilot Discard brings back removed steps, keeps channel defaults and asks before undoing later edits fixes NV-9636 ([#13695](https://github.com/novuhq/novu/pull/13695))
- **api-service,dashboard:** the audit log names the agent and the plan, outlines a focused row and fits at 1440 px fixes NV-9994 ([#13886](https://github.com/novuhq/novu/pull/13886))
- **dashboard:** the audit log names its 12-month limit only where it matters fixes NV-9852 ([#13868](https://github.com/novuhq/novu/pull/13868))
- **dashboard:** the audit log works by keyboard, and Back closes its drawer fixes NV-9885 ([#13862](https://github.com/novuhq/novu/pull/13862))
- **dashboard:** the audit log drawer's Newer and Older go across pages fixes NV-9881 ([#13860](https://github.com/novuhq/novu/pull/13860))
- **dashboard:** the audit log's View history shows a resource's whole history fixes NV-9882 ([#13856](https://github.com/novuhq/novu/pull/13856))
- **api,dashboard:** Harden Novu bridge and LaunchDarkly identify fixes NV-9962 ([#13852](https://github.com/novuhq/novu/pull/13852))
- **dashboard:** Agent channel picker lists only the current environment's integrations fixes NV-9953 ([#13825](https://github.com/novuhq/novu/pull/13825))
- **dashboard:** an audit log link with a filter the log doesn't know says so, and the link is fixed fixes NV-9872 ([#13826](https://github.com/novuhq/novu/pull/13826))
- **api-service,dal,dashboard:** publish agent channels by integration identifier fixes NV-9947 ([#13813](https://github.com/novuhq/novu/pull/13813))
- **dashboard:** Replace credentials shows only when an integration has a saved secret fixes NV-9952 ([#13822](https://github.com/novuhq/novu/pull/13822))
- **api-service,dashboard,dal,shared:** a merged audit log update keeps each save, within size limits fixes NV-9856 ([#13820](https://github.com/novuhq/novu/pull/13820))
- **dashboard,application-generic:** the audit log drawer shows each changed field before and after, by part of the workflow fixes NV-9883 ([#13818](https://github.com/novuhq/novu/pull/13818))
- **api-service,dashboard:** a layout duplicate names its source by id and name fixes NV-9880 ([#13797](https://github.com/novuhq/novu/pull/13797))
- **api-service,dashboard,dal,application-generic:** environment.published lists each published item as data fixes NV-9867 ([#13795](https://github.com/novuhq/novu/pull/13795))
- **dashboard:** agent What's next Connect guides sign users in with subscriber tokens fixes NV-9933 ([#13792](https://github.com/novuhq/novu/pull/13792))
- **dashboard:** environment Webhooks and audit log webhooks link to each other fixes NV-9875 ([#13788](https://github.com/novuhq/novu/pull/13788))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Claude
- Claude Fable 5.2
- Claude Opus 5.5
- Claude Opus 5.6
- Cursor Agent @cursoragent
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Himanshu Garg @merrcury
- Nikita Grossman @nikitagrossman
- Paweł Tymczuk @LetItRock
- Swapnil Thite @thiteswapnil1212-hue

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