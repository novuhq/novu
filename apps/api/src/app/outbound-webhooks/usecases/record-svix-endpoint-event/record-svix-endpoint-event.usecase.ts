import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuditActorInput, AuditLogService, CacheService, PinoLogger, SvixClient } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { AuditActionEnum, AuditActorTypeEnum, AuditResourceTypeEnum, AuditSourceEnum } from '@novu/shared';
import { Webhook, WebhookVerificationError } from 'svix';

/** The operational events Svix sends about an environment's webhook endpoints, and what each one records. */
const ENDPOINT_ACTIONS: Record<string, AuditActionEnum> = {
  'endpoint.created': AuditActionEnum.WEBHOOK_ENDPOINT_CREATED,
  'endpoint.updated': AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
  'endpoint.deleted': AuditActionEnum.WEBHOOK_ENDPOINT_DELETED,
  'endpoint.disabled': AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
  'endpoint.enabled': AuditActionEnum.WEBHOOK_ENDPOINT_ENABLED,
};

/** The Svix app of an environment is created with this id; see `generateWebhookAppId`. */
const APP_UID_PATTERN = /^o-([a-f0-9]{24})-e-([a-f0-9]{24})$/;

const SVIX_ACTOR: AuditActorInput = { type: AuditActorTypeEnum.SERVICE, id: AuditSourceEnum.SVIX, name: 'Svix' };

/** How long a Svix message stays recorded against a repeat: past the day or so Svix keeps retrying a delivery. */
const MESSAGE_CLAIM_TTL_SECONDS = 3 * 24 * 60 * 60;

type EndpointEventData = {
  appId: string;
  appUid?: string | null;
  endpointId: string;
  endpointUid?: string | null;
  trigger?: 'manual' | 'automatic';
};

type SvixEndpointEvent = { type: string; data: EndpointEventData };

export type SvixEventHeaders = { 'svix-id': string; 'svix-timestamp': string; 'svix-signature': string };

/**
 * Records changes to an environment's webhook endpoints, which people make in Svix's portal inside the dashboard,
 * from the operational webhooks Svix sends about them. Svix doesn't say who made a change, so it shows an unknown
 * person from the dashboard; Svix turning off an endpoint that keeps failing shows Svix.
 */
@Injectable()
export class RecordSvixEndpointEvent {
  constructor(
    private readonly environmentRepository: EnvironmentRepository,
    private readonly auditLogService: AuditLogService,
    private readonly cacheService: CacheService,
    private readonly logger: PinoLogger,
    @Inject('SVIX_CLIENT') private readonly svix: SvixClient
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(payload: string, headers: SvixEventHeaders): Promise<void> {
    const event = this.verify(payload, headers);
    const action = ENDPOINT_ACTIONS[event.type];

    if (!action) {
      return;
    }

    // An environment's Svix app is created with an id naming its organization and environment.
    const appUid = event.data.appUid;
    const match = appUid ? APP_UID_PATTERN.exec(appUid) : null;

    if (!appUid || !match) {
      return;
    }

    const [, organizationId, environmentId] = match;

    // Nothing is read, or asked of Svix, unless audit logs are on for the organization.
    const audit = await this.auditLogService.forOrganization(organizationId);
    const environment = await audit.read(() =>
      this.environmentRepository.findOne(
        { _id: environmentId, _organizationId: organizationId, webhookAppId: appUid },
        '_id _organizationId'
      )
    );

    // Svix sends every app's events; one this deployment doesn't hold belongs to another region.
    if (!environment) {
      return;
    }

    // Svix delivers a message again when it doesn't hear back in time: each message records once.
    if (!(await this.claimMessage(headers['svix-id']))) {
      return;
    }

    const isAutomatic = event.type === 'endpoint.disabled' && event.data.trigger === 'automatic';

    await audit.record(async () => ({
      action,
      environmentId: environment._id,
      resource: {
        type: AuditResourceTypeEnum.WEBHOOK_ENDPOINT,
        id: event.data.endpointId,
        ...(event.data.endpointUid ? { identifier: event.data.endpointUid } : {}),
        name: await this.findEndpointUrl(event),
      },
      actor: isAutomatic ? SVIX_ACTOR : { type: AuditActorTypeEnum.UNKNOWN },
      source: isAutomatic ? AuditSourceEnum.SVIX : AuditSourceEnum.DASHBOARD,
    }));
  }

  /** Claims a Svix message for the audit log across API instances; `false` when a delivery of it already did. */
  private async claimMessage(messageId: string): Promise<boolean> {
    try {
      const claimed = await this.cacheService.setIfNotExist(`audit-log:svix-message:${messageId}`, '1', {
        ttl: MESSAGE_CLAIM_TTL_SECONDS,
        jitter: false,
      });

      // `null` means an earlier delivery set it; with no cache to claim it in, the message records.
      return claimed !== null;
    } catch (error) {
      this.logger.warn({ err: error, messageId }, 'Could not claim a Svix message; recording it');

      return true;
    }
  }

  private verify(payload: string, headers: SvixEventHeaders): SvixEndpointEvent {
    const secret = process.env.SVIX_OPERATIONAL_WEBHOOK_SECRET;

    if (!secret) {
      throw new BadRequestException('Svix operational webhooks are not set up');
    }

    try {
      return new Webhook(secret).verify(payload, headers) as SvixEndpointEvent;
    } catch (error) {
      if (error instanceof WebhookVerificationError) {
        throw new UnauthorizedException('Invalid Svix signature');
      }

      throw error;
    }
  }

  /** An endpoint is named by its URL, as the portal shows it; a deleted one can't be read, so it goes by its id. */
  private async findEndpointUrl(event: SvixEndpointEvent): Promise<string> {
    if (event.type === 'endpoint.deleted' || !this.svix) {
      return event.data.endpointUid ?? event.data.endpointId;
    }

    try {
      return (await this.svix.endpoint.get(event.data.appId, event.data.endpointId)).url;
    } catch {
      return event.data.endpointUid ?? event.data.endpointId;
    }
  }
}
