import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  AuditActorInput,
  AuditLogService,
  AuditScope,
  CacheService,
  PinoLogger,
  SvixClient,
  WebhookEndpointState,
  WebhookEndpointStates,
} from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { AuditActionEnum, AuditActorTypeEnum, AuditResourceTypeEnum, AuditSourceEnum } from '@novu/shared';
import { Webhook, WebhookVerificationError } from 'svix';
import { env } from '../../../../config/env';
import { EndpointTogglePairs } from './endpoint-toggle-pairs';
import { EndpointChange, endpointUpdateChanges, recordedEndpointUrl } from './endpoint-update-changes';

/** The operational events Svix sends about an environment's webhook endpoints, and what each one records. */
const ENDPOINT_ACTIONS: Record<string, AuditActionEnum> = {
  'endpoint.created': AuditActionEnum.WEBHOOK_ENDPOINT_CREATED,
  'endpoint.updated': AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
  'endpoint.deleted': AuditActionEnum.WEBHOOK_ENDPOINT_DELETED,
  'endpoint.disabled': AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
  'endpoint.enabled': AuditActionEnum.WEBHOOK_ENDPOINT_ENABLED,
};

/**
 * How long an update about an endpoint the audit log has no state for waits for the toggle Svix may send with it, so
 * turning an endpoint on or off records one row whichever of its two events arrives first. They arrive within
 * milliseconds of each other.
 */
export const TOGGLE_WAIT_MS = 2 * 1000;

/** How long what a message from Svix found is kept: Svix delivers a message again for about a day after a failure. */
const SVIX_MESSAGE_TTL_SECONDS = 2 * 24 * 60 * 60;

/** The Svix app of an environment is created with this id; see `generateWebhookAppId`. */
const APP_UID_PATTERN = /^o-([a-f0-9]{24})-e-([a-f0-9]{24})$/;

/** The organization's audit log webhooks have a Svix app of their own, with this id. */
const AUDIT_APP_UID_PATTERN = /^o-([a-f0-9]{24})-audit$/;

const SVIX_ACTOR: AuditActorInput = { type: AuditActorTypeEnum.SERVICE, id: AuditSourceEnum.SVIX, name: 'Svix' };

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
 * Records changes to webhook endpoints, which people make in Svix's portal inside the dashboard, from the operational
 * webhooks Svix sends about them: an environment's endpoints, and the organization's audit log endpoints, which belong
 * to no environment. Svix doesn't say who made a change, so it shows an unknown person from the dashboard; Svix
 * turning off an endpoint that keeps failing shows Svix.
 *
 * Svix's `endpoint.updated` names only the endpoint, and comes with every toggle and secret rotation too, so each event
 * is compared with what the audit log last saw of the endpoint (`WebhookEndpointStates`, kept in the cache), and each
 * toggle is matched with its update (`EndpointTogglePairs`): a toggle records one row, a rotation records
 * `webhook_endpoint.secret_rotated`, and an update records the settings it changed.
 * The signing secret is read only to fingerprint it, and never reaches the event, the log or the cache.
 */
@Injectable()
export class RecordSvixEndpointEvent {
  /** How long an update about an endpoint with no state waits for its toggle; see `TOGGLE_WAIT_MS`. */
  toggleWaitMs = TOGGLE_WAIT_MS;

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

    const owner = appOwnerOf(event.data.appUid);

    if (!owner) {
      return;
    }

    // Nothing is read, or asked of Svix, unless audit logs are on for the organization. On Cloud that needs the
    // organization here on a plan with audit logs, so an audit app of another region's organization records nothing.
    const audit = await this.auditLogService.forOrganization(owner.organizationId);
    const environmentId = owner.environmentId ? await this.findEnvironmentId(audit, owner, owner.environmentId) : null;

    // Svix sends every app's events; an environment this deployment doesn't hold belongs to another region.
    if (environmentId === undefined || !audit.isRecording) {
      return;
    }

    const { changes, name } = await this.changesOf(event, action, headers['svix-id']);
    const isAutomatic = event.type === 'endpoint.disabled' && event.data.trigger === 'automatic';

    for (const change of changes) {
      await audit.record({
        action: change.action,
        ...(environmentId ? { environmentId } : { details: { webhooks: 'Audit logs' } }),
        resource: {
          type: AuditResourceTypeEnum.WEBHOOK_ENDPOINT,
          id: event.data.endpointId,
          ...(event.data.endpointUid ? { identifier: event.data.endpointUid } : {}),
          name,
        },
        ...(change.before ? { before: change.before, after: change.after } : {}),
        ...(change.secretFields ? { secretFields: change.secretFields } : {}),
        actor: isAutomatic ? SVIX_ACTOR : { type: AuditActorTypeEnum.UNKNOWN },
        source: isAutomatic ? AuditSourceEnum.SVIX : AuditSourceEnum.DASHBOARD,
        // Svix delivers a message again after a failed attempt; each change it reported is recorded once.
        idempotencyKey: `svix:${headers['svix-id']}:${change.action}`,
      });
    }
  }

  /**
   * What the event records, compared with what the audit log last saw of the endpoint, and the endpoint's name: its
   * URL as the portal shows it, without the parts that can hold a key, else its uid or id. Without Svix, or when Svix
   * or the cache can't be read, it records the event as Svix sent it.
   */
  private async changesOf(
    event: SvixEndpointEvent,
    action: AuditActionEnum,
    messageId: string
  ): Promise<{ changes: EndpointChange[]; name: string }> {
    const fallback = { changes: [{ action }], name: event.data.endpointUid ?? event.data.endpointId };

    if (!this.svix) {
      return fallback;
    }

    try {
      // Svix delivers a message again after a failed attempt. Comparing again would find the endpoint as the first
      // delivery left it, so each delivery records what the first one found.
      const delivered = await this.cacheService.get(svixMessageKey(messageId));

      if (delivered) {
        return JSON.parse(delivered) as { changes: EndpointChange[]; name: string };
      }

      const found = await this.compare(new WebhookEndpointStates(this.svix, this.cacheService), event, fallback.name);
      await this.cacheService.set(svixMessageKey(messageId), JSON.stringify(found), { ttl: SVIX_MESSAGE_TTL_SECONDS });

      return found;
    } catch (error) {
      this.logger.warn(
        { err: error, endpointId: event.data.endpointId, eventType: event.type },
        'Could not compare the webhook endpoint with its last state; recording the event as Svix sent it'
      );

      return fallback;
    }
  }

  private async compare(
    states: WebhookEndpointStates,
    event: SvixEndpointEvent,
    fallbackName: string
  ): Promise<{ changes: EndpointChange[]; name: string }> {
    const { appId, endpointId } = event.data;
    const previous = await states.load(endpointId);
    const pairs = new EndpointTogglePairs(this.cacheService);

    if (event.type === 'endpoint.deleted') {
      await states.forget(endpointId);

      return {
        changes: [{ action: AuditActionEnum.WEBHOOK_ENDPOINT_DELETED }],
        name: previous ? recordedEndpointUrl(previous.settings.url) : fallbackName,
      };
    }

    if (event.type !== 'endpoint.updated') {
      // A new endpoint, or one turned on or off: recorded as it is. Its secret is read only when it isn't known yet.
      const current = await states.current(appId, endpointId, !previous?.secretFingerprint);

      await states.save(endpointId, {
        ...current,
        secretFingerprint: current.secretFingerprint ?? previous?.secretFingerprint,
      });

      if (event.type !== 'endpoint.created') {
        await pairs.toggle(endpointId);
      }

      return { changes: [{ action: ENDPOINT_ACTIONS[event.type] }], name: recordedEndpointUrl(current.settings.url) };
    }

    const before = previous ?? (await this.waitForToggle(states, endpointId));
    const current = await states.current(appId, endpointId, true);
    const name = recordedEndpointUrl(current.settings.url);

    await states.save(endpointId, {
      ...current,
      secretFingerprint: current.secretFingerprint ?? before?.secretFingerprint,
    });

    // With no state before it, it is an update Novu can't describe.
    if (!before) {
      return { changes: [{ action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED }], name };
    }

    const changes = endpointUpdateChanges(before, current);
    // Svix sends an update with every toggle, which the toggle's own event records.
    const isToggleUpdate = await pairs.isToggleUpdate(endpointId, {
      changesNothing: changes.length === 0,
      showsToggle: before.settings.disabled !== current.settings.disabled,
    });

    if (changes.length > 0 || isToggleUpdate) {
      return { changes, name };
    }

    // An update the endpoint doesn't show, such as one to its headers.
    return { changes: [{ action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED }], name };
  }

  /**
   * An update about an endpoint the audit log has no state for may be one half of turning it on or off, whose other
   * half is on its way: waits for it, then reads what the toggle remembered.
   */
  private async waitForToggle(
    states: WebhookEndpointStates,
    endpointId: string
  ): Promise<WebhookEndpointState | undefined> {
    await new Promise((resolve) => setTimeout(resolve, this.toggleWaitMs));

    return states.load(endpointId);
  }

  /** The environment whose app it is, when this deployment holds it; `undefined` when it doesn't. */
  private async findEnvironmentId(
    audit: AuditScope,
    owner: AppOwner,
    environmentId: string
  ): Promise<string | undefined> {
    const environment = await audit.read(() =>
      this.environmentRepository.findOne(
        { _id: environmentId, _organizationId: owner.organizationId, webhookAppId: owner.appUid },
        '_id _organizationId'
      )
    );

    return environment?._id;
  }

  private verify(payload: string, headers: SvixEventHeaders): SvixEndpointEvent {
    const secret = env.SVIX_OPERATIONAL_WEBHOOK_SECRET;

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
}

type AppOwner = { appUid: string; organizationId: string; environmentId?: string };

function svixMessageKey(messageId: string): string {
  return `audit_webhooks:svix_message:${messageId}`;
}

/**
 * Whose Svix app it is, from the id it was created with: an environment's (naming its organization and environment),
 * or the organization's audit log app. `undefined` for any other app.
 */
function appOwnerOf(appUid: string | null | undefined): AppOwner | undefined {
  if (!appUid) {
    return undefined;
  }

  const environmentApp = APP_UID_PATTERN.exec(appUid);

  if (environmentApp) {
    return { appUid, organizationId: environmentApp[1], environmentId: environmentApp[2] };
  }

  const auditApp = AUDIT_APP_UID_PATTERN.exec(appUid);

  return auditApp ? { appUid, organizationId: auditApp[1] } : undefined;
}
