import {
  CalculateLimitNovuIntegration,
  ConditionsFilter,
  GetActiveIntegrations,
  GetDecryptedIntegrations,
  NormalizeVariables,
  SelectIntegration,
} from '@novu/application-generic';
import { AutoConfigureIntegration } from './auto-configure-integration/auto-configure-integration.usecase';
import { AzureSetupOauthCallback } from './azure-setup-oauth-callback/azure-setup-oauth-callback.usecase';
import { ChatOauthCallback } from './chat-oauth-callback/chat-oauth-callback.usecase';
import { MsTeamsOauthCallback } from './chat-oauth-callback/msteams-oauth-callback/msteams-oauth-callback.usecase';
import { SlackOauthCallback } from './chat-oauth-callback/slack-oauth-callback/slack-oauth-callback.usecase';
import { WebexOauthCallback } from './chat-oauth-callback/webex-oauth-callback/webex-oauth-callback.usecase';
import { CheckIntegration } from './check-integration/check-integration.usecase';
import { CheckIntegrationEMail } from './check-integration/check-integration-email.usecase';
import { ConsumeIntegrationStoreTelegramMobileLink } from './consume-integration-store-telegram-mobile-link/consume-integration-store-telegram-mobile-link.usecase';
import { CreateIntegration } from './create-integration/create-integration.usecase';
import { CreateNovuIntegrations } from './create-novu-integrations/create-novu-integrations.usecase';
import { GenerateAzureSetupOauthUrl } from './generate-azure-setup-oauth-url/generate-azure-setup-oauth-url.usecase';
import { ConnectContextVerifier } from './generate-chat-oath-url/connect-context-verifier.service';
import { GenerateChatOauthUrl } from './generate-chat-oath-url/generate-chat-oauth-url.usecase';
import { GenerateConnectOauthUrl } from './generate-chat-oath-url/generate-connect-oauth-url.usecase';
import { GenerateLinkUserOauthUrl } from './generate-chat-oath-url/generate-link-user-oauth-url.usecase';
import { GenerateMsTeamsOauthUrl } from './generate-chat-oath-url/generate-msteams-oath-url/generate-msteams-oauth-url.usecase';
import { GenerateSlackOauthUrl } from './generate-chat-oath-url/generate-slack-oath-url/generate-slack-oauth-url.usecase';
import { GenerateWebexOauthUrl } from './generate-chat-oath-url/generate-webex-oath-url/generate-webex-oauth-url.usecase';
import { GenerateMsTeamsArmTemplate } from './generate-msteams-arm-template/generate-msteams-arm-template.usecase';
import { GetMsTeamsArmTemplate } from './generate-msteams-arm-template/get-msteams-arm-template.usecase';
import { GetBrevoAccount } from './get-brevo-account/get-brevo-account.usecase';
import { GetInAppActivated } from './get-in-app-activated/get-in-app-activated.usecase';
import { GetIntegrationStoreTelegramMobileLinkStatus } from './get-integration-store-telegram-mobile-link-status/get-integration-store-telegram-mobile-link-status.usecase';
import { GetIntegrations } from './get-integrations/get-integrations.usecase';
import { GetPostmarkServer } from './get-postmark-server/get-postmark-server.usecase';
import { GetWebhookSupportStatus } from './get-webhook-support-status/get-webhook-support-status.usecase';
import { IssueIntegrationStoreTelegramMobileLink } from './issue-integration-store-telegram-mobile-link/issue-integration-store-telegram-mobile-link.usecase';
import { ListMailgunDomains } from './list-mailgun-domains/list-mailgun-domains.usecase';
import { MsTeamsHealthCheck } from './msteams-health-check/msteams-health-check.usecase';
import { RemoveIntegration } from './remove-integration/remove-integration.usecase';
import { SendIntegrationTestMessage } from './send-integration-test-message/send-integration-test-message.usecase';
import { SetIntegrationAsPrimary } from './set-integration-as-primary/set-integration-as-primary.usecase';
import { SlackQuickSetup } from './slack-quick-setup/slack-quick-setup.usecase';
import { SlackTestMessage } from './slack-test-message/slack-test-message.usecase';
import { TestIntegrationConnection } from './test-integration-connection/test-integration-connection.usecase';
import { UpdateIntegration } from './update-integration/update-integration.usecase';
import { CompleteWhatsAppSignupLink } from './whatsapp/complete-whatsapp-signup-link.usecase';
import { GetWhatsAppSignupLinkStatus } from './whatsapp/get-whatsapp-signup-link-status.usecase';
import { IssueWhatsAppSignupLink } from './whatsapp/issue-whatsapp-signup-link.usecase';
import { WhatsAppEmbeddedSignup } from './whatsapp/whatsapp-embedded-signup.usecase';
import { WhatsAppEmbeddedSignupAvailability } from './whatsapp/whatsapp-embedded-signup-availability.usecase';
import { WhatsAppValidateToken } from './whatsapp/whatsapp-validate-token.usecase';

export const USE_CASES = [
  GetInAppActivated,
  GetWebhookSupportStatus,
  CreateIntegration,
  AutoConfigureIntegration,
  ConditionsFilter,
  GetIntegrations,
  GetActiveIntegrations,
  SelectIntegration,
  GetDecryptedIntegrations,
  UpdateIntegration,
  RemoveIntegration,
  CheckIntegration,
  CheckIntegrationEMail,
  CalculateLimitNovuIntegration,
  SetIntegrationAsPrimary,
  CreateNovuIntegrations,
  NormalizeVariables,
  GenerateChatOauthUrl,
  ConnectContextVerifier,
  GenerateConnectOauthUrl,
  GenerateLinkUserOauthUrl,
  GenerateSlackOauthUrl,
  GenerateMsTeamsOauthUrl,
  GenerateWebexOauthUrl,
  GenerateMsTeamsArmTemplate,
  GetMsTeamsArmTemplate,
  AzureSetupOauthCallback,
  GenerateAzureSetupOauthUrl,
  SlackOauthCallback,
  MsTeamsOauthCallback,
  WebexOauthCallback,
  ChatOauthCallback,
  MsTeamsHealthCheck,
  TestIntegrationConnection,
  ListMailgunDomains,
  GetPostmarkServer,
  GetBrevoAccount,
  SlackQuickSetup,
  SlackTestMessage,
  SendIntegrationTestMessage,
  WhatsAppValidateToken,
  WhatsAppEmbeddedSignup,
  WhatsAppEmbeddedSignupAvailability,
  IssueWhatsAppSignupLink,
  GetWhatsAppSignupLinkStatus,
  CompleteWhatsAppSignupLink,
  IssueIntegrationStoreTelegramMobileLink,
  GetIntegrationStoreTelegramMobileLinkStatus,
  ConsumeIntegrationStoreTelegramMobileLink,
];
