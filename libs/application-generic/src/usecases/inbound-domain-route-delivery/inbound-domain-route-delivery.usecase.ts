import { BadRequestException, Injectable } from '@nestjs/common';
import { signNovuRequest } from '@novu/bridge-signature';
import { AgentIntegrationRepository, DomainEntity, DomainRouteEntity, IntegrationRepository } from '@novu/dal';
import { HttpHeaderKeysEnum } from '@novu/framework/internal';
import {
  AGENT_INBOX_PROVIDER_IDS,
  ChannelTypeEnum,
  EmailWebhookPayload,
  FeatureFlagsKeysEnum,
  InboundEmailAttachment,
  WebhookEventEnum,
  WebhookObjectTypeEnum,
} from '@novu/shared';
import { IFrom, IHeaders, IInboundParseAttachment, ITo } from '../../dtos/inbound-parse-job.dto';
import { decryptSecret } from '../../encryption/encrypt-provider';
import { PinoLogger } from '../../logging';
import { FeatureFlagsService } from '../../services/feature-flags';
import { HttpClientService } from '../../services/http-client/http-client.service';
import { getNovuServiceCa } from '../../services/tls';
import { pickAgentInboxIntegration } from '../../utils/agent-shared-inbox';
import { normalizeReferences } from '../../utils/inbound-email-references';
import type { InboundEmailWebhookObject } from '../../webhooks/dtos/inbound-email-webhook.dto';
import { SendWebhookMessage } from '../../webhooks/usecases/send-webhook-message/send-webhook-message.usecase';
import { AttachmentRehydrator } from './attachment-rehydrator';

/*
 * Defensive per-attachment limit for inline (S3-not-configured) content before
 * base64-encoding it into the agent webhook payload. The inbound-mail producer
 * already enforces a 5 MB inline cap, but this consumer must not assume an
 * upstream guarantee: an oversized inline payload arriving here would trigger
 * significant memory pressure during base64 construction. Mirror the producer
 * cap and skip the binary (forward metadata only) when it is exceeded.
 */
const MAX_INLINE_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_HEADERS_BYTES = 16 * 1024;

function toIsoDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);

  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function toWebhookDate(value: Date | string): string | null {
  const date = value instanceof Date ? value : new Date(value);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeMailHeaders(
  headers: InboundDomainRouteMailInput['headers'] | undefined
): Record<string, string> | undefined {
  if (!headers) {
    return undefined;
  }

  const normalized: Record<string, string> = {};
  let totalSize = 0;

  for (const [key, value] of Object.entries(headers)) {
    const stringValue = Array.isArray(value) ? value.join(', ') : String(value ?? '');
    const entrySize = Buffer.byteLength(key) + Buffer.byteLength(stringValue);

    if (totalSize + entrySize > MAX_HEADERS_BYTES) {
      continue;
    }

    normalized[key] = stringValue;
    totalSize += entrySize;
  }

  if (Object.keys(normalized).length === 0) {
    return undefined;
  }

  return normalized;
}

export interface RoutableDomain
  extends Pick<
    DomainEntity,
    '_id' | 'name' | 'status' | 'mxRecordConfigured' | '_environmentId' | '_organizationId' | 'data'
  > {}

export interface InboundDomainRouteMailInput {
  from: IFrom[];
  to: ITo[];
  subject: string;
  html: string;
  text: string;
  headers: IHeaders;
  attachments?: IInboundParseAttachment[];
  messageId: string;
  inReplyTo?: string;
  references?: string | string[];
  date: Date | string;
  cc?: ITo[];
  bcc?: ITo[];
  /**
   * Sender-authentication verdicts (`'pass'` / `'failed'`) computed by the
   * inbound-mail service. Forwarded to the agent webhook so the agent runtime
   * can decide whether to trust the spoofable `from` address for subscriber
   * resolution. Optional because the dashboard route-preview path builds a
   * synthetic mail without them.
   */
  dkim?: string;
  spf?: string;
  /**
   * The domains those verdicts vouch for (see `IInboundParseDataDto`). The
   * agent runtime trusts `from` only when one of them is its domain.
   */
  dkimDomains?: string[];
  spfDomain?: string | null;
}

@Injectable()
export class InboundDomainRouteDelivery {
  constructor(
    private readonly sendWebhookMessage: SendWebhookMessage,
    private readonly httpClientService: HttpClientService,
    private readonly integrationRepository: IntegrationRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly attachmentRehydrator: AttachmentRehydrator,
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  buildDomainRouteWebhookPayload(
    domain: RoutableDomain,
    route: DomainRouteEntity,
    mail: InboundDomainRouteMailInput,
    rehydratedAttachments: InboundEmailAttachment[]
  ): InboundEmailWebhookObject {
    return {
      domain: {
        id: domain._id,
        name: domain.name,
        data: domain.data ?? {},
      },
      route: {
        address: route.address,
        data: route.data ?? {},
      },
      mail: {
        from: mail.from,
        to: mail.to,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        headers: mail.headers,
        attachments: rehydratedAttachments,
        messageId: mail.messageId,
        inReplyTo: mail.inReplyTo,
        references: mail.references,
        date: toWebhookDate(mail.date),
        cc: mail.cc,
        bcc: mail.bcc,
      },
    };
  }

  async deliverToWebhook(params: {
    environmentId: string;
    organizationId: string;
    domain: RoutableDomain;
    route: DomainRouteEntity;
    mail: InboundDomainRouteMailInput;
  }): Promise<{ latencyMs: number; skipped: boolean }> {
    const started = Date.now();
    const shouldUseSignedUrls = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_INBOUND_WEBHOOK_ATTACHMENT_URLS_ENABLED,
      organization: { _id: params.organizationId },
      defaultValue: false,
    });
    const attachments = shouldUseSignedUrls
      ? await this.attachmentRehydrator.createSignedUrls(params.mail.attachments)
      : await this.attachmentRehydrator.rehydrate(params.mail.attachments);
    const payload = this.buildDomainRouteWebhookPayload(params.domain, params.route, params.mail, attachments);
    const result = await this.sendWebhookMessage.execute({
      environmentId: params.environmentId,
      organizationId: params.organizationId,
      eventType: WebhookEventEnum.EMAIL_RECEIVED,
      objectType: WebhookObjectTypeEnum.EMAIL_INBOUND,
      payload: { object: payload },
    });

    return {
      latencyMs: Date.now() - started,
      skipped: result === undefined,
    };
  }

  async deliverToAgent(params: {
    domain: RoutableDomain;
    route: DomainRouteEntity;
    mail: InboundDomainRouteMailInput;
    toAddress: string;
    /** Decoded Novu Message._id from a trailing `+nv{base36}` Reply-To token. */
    originToken?: string;
    /**
     * Shared-inbox path: the integration already matched by routing key.
     * Without this, an agent linked to both inboxes would sign the webhook
     * with whichever row Mongo returned first.
     */
    integrationId?: string;
  }): Promise<{ httpStatus: number; body: unknown; latencyMs: number }> {
    this.logger.info({ toAddress: params.toAddress }, 'Delivering inbound email to agent');

    const started = Date.now();
    const agentId = params.route.destination;

    if (!agentId) {
      this.throwError(`Agent route for ${params.toAddress} has no destination`);
    }

    const { identifier: integrationIdentifier, secretKey } = await this.resolveIntegration(
      agentId,
      params.domain._environmentId,
      params.domain._organizationId,
      params.integrationId
    );

    const payload = this.buildAgentEmailWebhookPayload(params.mail, {
      domain: params.domain,
      route: params.route,
      originToken: params.originToken,
    });
    const apiBaseUrl = process.env.API_ROOT_URL;

    if (!apiBaseUrl) {
      this.throwError('API_ROOT_URL environment variable is not set — cannot forward inbound email to agent webhook');
    }

    const url = `${apiBaseUrl}/v1/agents/${encodeURIComponent(agentId)}/webhook/${encodeURIComponent(integrationIdentifier)}`;
    const body = JSON.stringify(payload);
    const signature = await signNovuRequest({ secretKeys: secretKey, request: { method: 'POST', body } });

    const response = await this.httpClientService.request<unknown>({
      url,
      method: 'POST',
      body,
      headers: { [HttpHeaderKeysEnum.NOVU_SIGNATURE]: signature, 'content-type': 'application/json' },
      timeout: 30_000,
      ca: getNovuServiceCa(),
    });

    return {
      httpStatus: response.statusCode,
      body: response.body,
      latencyMs: Date.now() - started,
    };
  }

  previewAgentMailPayload(
    mail: InboundDomainRouteMailInput,
    options?: { domain?: RoutableDomain; route?: DomainRouteEntity; originToken?: string }
  ): EmailWebhookPayload {
    return this.buildAgentEmailWebhookPayload(mail, options);
  }

  private buildAgentEmailWebhookPayload(
    mail: InboundDomainRouteMailInput,
    options?: { domain?: RoutableDomain; route?: DomainRouteEntity; originToken?: string }
  ): EmailWebhookPayload {
    const from = mail.from[0];
    const refs = normalizeReferences(mail.references);
    const headers = normalizeMailHeaders(mail.headers);

    return {
      messageId: mail.messageId,
      inReplyTo: mail.inReplyTo ?? undefined,
      references: refs.length > 0 ? refs.join(' ') : undefined,
      dkim: mail.dkim,
      spf: mail.spf,
      dkimDomains: mail.dkimDomains,
      spfDomain: mail.spfDomain,
      from: { address: from.address, name: from.name },
      to: mail.to.map((t: { address: string; name?: string }) => ({
        address: t.address,
        name: t.name,
      })),
      subject: mail.subject,
      text: mail.text || undefined,
      html: mail.html || undefined,
      headers,
      originToken: options?.originToken,
      domain: options?.domain
        ? {
            id: options.domain._id,
            name: options.domain.name,
            data: options.domain.data ?? {},
          }
        : undefined,
      route: options?.route
        ? {
            address: options.route.address,
            data: options.route.data ?? {},
          }
        : undefined,
      attachments: mail.attachments?.map((att) => {
        /*
         * Inline-mode (S3-not-configured) fallback: the inbound-mail server
         * embedded the binary in the queue payload. Forward it to the agent
         * webhook as base64 — the downstream `chat-adapter-email` parser
         * already accepts both `contentBase64` and `url` (see
         * packages/chat-adapter-email/src/message-parser.ts).
         */
        if (!att.url && att.content && Array.isArray(att.content.data)) {
          if (att.content.data.length > MAX_INLINE_ATTACHMENT_BYTES || att.size > MAX_INLINE_ATTACHMENT_BYTES) {
            this.logger.warn(
              {
                filename: att.filename,
                declaredSize: att.size,
                actualByteLength: att.content.data.length,
                cap: MAX_INLINE_ATTACHMENT_BYTES,
              },
              'Inline attachment exceeds max supported size; forwarding metadata only (configure S3 to support larger files)'
            );

            return {
              filename: att.filename,
              contentType: att.contentType,
              size: att.size,
            };
          }

          return {
            filename: att.filename,
            contentType: att.contentType,
            size: att.size,
            contentBase64: Buffer.from(att.content.data).toString('base64'),
          };
        }

        return {
          filename: att.filename,
          contentType: att.contentType,
          size: att.size,
          url: att.url,
        };
      }),
      date: toIsoDate(mail.date),
    };
  }

  private async resolveIntegration(
    agentId: string,
    environmentId: string,
    organizationId: string,
    integrationId?: string
  ): Promise<{ identifier: string; secretKey: string }> {
    const links = await this.agentIntegrationRepository.findLinksForAgents({
      organizationId,
      environmentId,
      agentIds: [agentId],
    });

    const integrationIds = links.map((l) => l._integrationId).filter(Boolean);

    if (integrationIds.length === 0) {
      this.throwError(`No integration linked to agent ${agentId}`);
    }

    const integrations = await this.integrationRepository.find(
      {
        _id: { $in: integrationIds },
        _environmentId: environmentId,
        _organizationId: organizationId,
        providerId: { $in: [...AGENT_INBOX_PROVIDER_IDS] },
        channel: ChannelTypeEnum.EMAIL,
        active: true,
      },
      'identifier credentials active providerId'
    );

    const integration = integrationId
      ? integrations.find((item) => String(item._id) === String(integrationId))
      : pickAgentInboxIntegration(integrations);

    if (!integration) {
      this.throwError(`No active NovuAgent email integration found for agent ${agentId}`);
    }

    const encryptedSecret = integration.credentials?.secretKey;

    if (!encryptedSecret) {
      this.throwError(
        `Integration ${integration.identifier} is missing its webhook secret — re-link the email integration to regenerate it`
      );
    }

    return { identifier: integration.identifier, secretKey: decryptSecret(encryptedSecret) };
  }

  private throwError(error: string): never {
    this.logger.error({ err: error }, 'Error delivering inbound email to agent');
    throw new BadRequestException(error);
  }
}
