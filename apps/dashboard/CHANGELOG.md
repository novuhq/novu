## v3.22.0 (2026-12-15)

### 🚀 Features

- **api-service,shared:** give integration credential masking its own feature flag fixes NV-9849 ([#13745](https://github.com/novuhq/novu/pull/13745))
- **providers,dashboard,shared,docs:** send through SES with SMTP credentials fixes NV-9749 ([#13743](https://github.com/novuhq/novu/pull/13743))
- **dashboard,api-service:** send a test from the connect form's credentials fixes NV-9742 ([#13651](https://github.com/novuhq/novu/pull/13651))
- **dashboard,application-generic:** open the audit event's resource from the drawer, and record Copilot-built workflows via Copilot fixes NV-9829 ([#13710](https://github.com/novuhq/novu/pull/13710))
- **dashboard:** fold rarely used setup fields under More options fixes NV-9750 ([#13703](https://github.com/novuhq/novu/pull/13703))
- **api-service,dashboard,js:** new Production environments require signed subscriber tokens fixes NV-9807 ([#13690](https://github.com/novuhq/novu/pull/13690))
- **dashboard,api-service,application-generic,shared:** audit logs tab, read API and Cloud webhooks fixes NV-9700 ([#13616](https://github.com/novuhq/novu/pull/13616))
- **dashboard:** nudge Production environments still on HMAC to signed subscriber tokens fixes NV-9813 ([#13688](https://github.com/novuhq/novu/pull/13688))
- **dashboard,api-service,shared,framework:** Copilot is opt-in, admins enable it from a nudge or settings fixes NV-9770 ([#13633](https://github.com/novuhq/novu/pull/13633))
- **dashboard:** link provider docs and API key pages in the integration drawer fixes NV-9741 ([#13648](https://github.com/novuhq/novu/pull/13648))
- **dashboard:** guided Mailjet setup in the integration store fixes NV-9718 ([#13590](https://github.com/novuhq/novu/pull/13590))
- **dashboard:** open an empty form to add an integration to another environment fixes NV-9736 ([#13634](https://github.com/novuhq/novu/pull/13634))
- **dashboard:** filter API requests by endpoint, method and key ending ([326812a343](https://github.com/novuhq/novu/commit/326812a343))
- **api-service,dashboard:** replace and verify integration credentials together fixes NV-9734 ([#13629](https://github.com/novuhq/novu/pull/13629))
- **api-service,dashboard,framework,shared:** forward unhandled platform events and proxy platform API calls fixes NV-9757 ([#13605](https://github.com/novuhq/novu/pull/13605))
- **dashboard:** hide HMAC switches while subscriber tokens are required fixes NV-9436 ([#13593](https://github.com/novuhq/novu/pull/13593))
- **dashboard,api-service:** test send after connecting a provider in the integration store fixes NV-9721 ([#13591](https://github.com/novuhq/novu/pull/13591))
- **dashboard:** guided Mandrill setup in the integration store fixes NV-9717 ([#13589](https://github.com/novuhq/novu/pull/13589))
- **dashboard:** guided Outlook 365 setup in the integration store fixes NV-9715 ([#13588](https://github.com/novuhq/novu/pull/13588))
- **dashboard,api-service:** Web Chat tester and Novu Connect sign in with subscriber tokens fixes NV-9439 ([#13578](https://github.com/novuhq/novu/pull/13578))
- **dashboard:** guided SNS setup in the integration store fixes NV-9714 ([#13587](https://github.com/novuhq/novu/pull/13587))

### 🩹 Fixes

- **js,react,dashboard:** fix subscriber token bugs and AI prompts before the 3.22.0 release fixes NV-9851 ([#13752](https://github.com/novuhq/novu/pull/13752))
- **dashboard:** stop workflow checklist from flooding Clerk with metadata updates fixes NV-9897 ([#13759](https://github.com/novuhq/novu/pull/13759))
- **dashboard,shared:** say where WhatsApp credentials live in the Meta app fixes NV-9733 ([#13756](https://github.com/novuhq/novu/pull/13756))
- **dashboard:** keep Copilot consent dialog content within its width fixes NV-9850 ([#13747](https://github.com/novuhq/novu/pull/13747))
- **dashboard:** keep plain integration settings editable before Replace credentials fixes NV-9848 ([#13744](https://github.com/novuhq/novu/pull/13744))
- **api-service,dashboard:** clear the kept verification error on a removed credential and offer the check for SNS fixes NV-9864 ([#13749](https://github.com/novuhq/novu/pull/13749))
- **providers,dashboard:** catch an unverified SES sender on Verify fixes NV-9745 ([#13738](https://github.com/novuhq/novu/pull/13738))
- **providers,api-service,dashboard:** say why an SNS test text won't arrive fixes NV-9735 ([#13736](https://github.com/novuhq/novu/pull/13736))
- **dashboard,api-service:** keep a failed integration check and show it on the card fixes NV-9753 ([#13731](https://github.com/novuhq/novu/pull/13731))
- **root:** bump vite past CVE-2026-140097 fixes NV-9840 ([#13728](https://github.com/novuhq/novu/pull/13728))
- **dashboard:** show integration conditions at the top of the integration drawer fixes NV-9755 ([#13726](https://github.com/novuhq/novu/pull/13726))
- **dashboard:** rename the Tool empty state's docs link to How tool works fixes NV-9754 ([#13724](https://github.com/novuhq/novu/pull/13724))
- **dashboard:** match the integration store's channel counts to the cards shown fixes NV-9752 ([#13723](https://github.com/novuhq/novu/pull/13723))
- **dashboard:** show the integration drawer's environment rows as clickable fixes NV-9751 ([#13722](https://github.com/novuhq/novu/pull/13722))
- **dashboard:** always show the integration card's actions menu fixes NV-9744 ([#13694](https://github.com/novuhq/novu/pull/13694))
- **dashboard:** remove subtitle from add provider drawer cards fixes NV-9748 ([#13701](https://github.com/novuhq/novu/pull/13701))
- **api-service,dashboard:** keep agent inbox integrations out of email primary fixes NV-9743 ([#13698](https://github.com/novuhq/novu/pull/13698))
- **dashboard:** remove suggested for you from add provider drawer fixes NV-9747 ([#13700](https://github.com/novuhq/novu/pull/13700))
- **dashboard:** drop installed indication from add provider drawer fixes NV-9746 ([#13699](https://github.com/novuhq/novu/pull/13699))
- **api-service,dashboard:** verify Slack request URLs before the agent is usable and show the URL in setup fixes NV-9820 ([#13697](https://github.com/novuhq/novu/pull/13697))
- **dashboard:** align the Copilot working spinner, match the Try asking icon to Figma and snap the panel to edges fixes NV-9792 ([#13663](https://github.com/novuhq/novu/pull/13663))
- **dashboard:** show the Copilot settings only with Copilot 2.0 fixes NV-9782 ([#13650](https://github.com/novuhq/novu/pull/13650))
- **dashboard:** star the primary environment rows in the integration drawer fixes NV-9740 ([#13647](https://github.com/novuhq/novu/pull/13647))
- **dashboard:** show the Amazon SNS logo in the integration store fixes NV-9728 ([#13620](https://github.com/novuhq/novu/pull/13620))
- **dashboard:** scope the integration drawer's actions to the selected environment fixes NV-9738 ([#13642](https://github.com/novuhq/novu/pull/13642))
- **dashboard:** explain why the Primary switch is locked fixes NV-9739 ([#13645](https://github.com/novuhq/novu/pull/13645))
- **dashboard:** create the IAM policy before the user in the SNS and SES guides fixes NV-9737 ([#13641](https://github.com/novuhq/novu/pull/13641))
- **dashboard:** send request filters only in a form the API accepts fixes NV-9678 ([fc77b67db9](https://github.com/novuhq/novu/commit/fc77b67db9))
- **dashboard:** keep the add-provider channel filter when going back fixes NV-9732 ([#13623](https://github.com/novuhq/novu/pull/13623))
- **dashboard:** match the integration store page padding to the design fixes NV-9730 ([#13622](https://github.com/novuhq/novu/pull/13622))
- **dashboard:** remove the Agents & connectors tab from the integration store fixes NV-9729 ([#13621](https://github.com/novuhq/novu/pull/13621))
- **root:** resolve high minimatch, http-proxy-middleware and moderate fast-xml-parser vulnerabilities fixes NV-9725 ([#13601](https://github.com/novuhq/novu/pull/13601))

### ❤️ Thank You

- Adam Chmara @ChmaraX
- Claude Fable 5.2
- Claude Opus 5.5
- Cursor Agent @cursoragent
- Dima Grossman @scopsy
- George Djabarov @djabarovgeorge
- Himanshu Garg @merrcury
- Nikita Grossman @nikitagrossman
- Paweł Tymczuk @LetItRock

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