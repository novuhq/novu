import { createHash } from 'node:crypto';
import type { CacheService } from '../../services/cache';
import type { SvixClient } from './svix-provider.service';

/** What people change about a webhook endpoint in Svix's portal, apart from its signing secret. */
export type WebhookEndpointSettings = {
  url: string;
  description: string;
  filterTypes: string[];
  channels: string[];
  rateLimit: number | null;
  disabled: boolean;
};

/**
 * What the audit log last saw of a webhook endpoint. Svix's `endpoint.updated` names only the endpoint, so what changed
 * is found by comparing the endpoint with this: a setting, a rotated signing secret, or nothing but turning it on or
 * off, which Svix also sends as an update.
 */
export type WebhookEndpointState = {
  settings: WebhookEndpointSettings;
  /** The first 16 hex characters of the signing secret's SHA-256: enough to see the secret change, never the secret. */
  secretFingerprint?: string;
  /**
   * When the endpoint was turned on or off, in milliseconds since the epoch, while the update Svix sends with that is
   * still to come. That update takes it, so each toggle is matched with one update and no more.
   */
  toggledAt?: number;
  /** When the update Svix sends with turning the endpoint on or off came before the toggle's own event, which takes it. */
  toggleUpdatedAt?: number;
};

/** An endpoint's state is kept this long after it was last written: a change, or its portal opening. */
export const WEBHOOK_ENDPOINT_STATE_TTL_SECONDS = 30 * 24 * 60 * 60;

/** How many of an app's endpoints are listed from Svix at once when its portal opens: Svix's largest page. */
const ENDPOINTS_PER_PAGE = 250;

/** The most pages of an app's endpoints listed when its portal opens: far more endpoints than an app has. */
const MAX_ENDPOINT_PAGES = 20;

/** How many endpoints are read from Svix at once while remembering an app's endpoints. */
const PARALLEL_ENDPOINTS = 10;

type StateCache = Pick<CacheService, 'get' | 'set' | 'del'>;

type SvixEndpoint = {
  url: string;
  description?: string | null;
  filterTypes?: string[] | null;
  channels?: string[] | null;
  rateLimit?: number | null;
  disabled?: boolean | null;
};

/** The settings of an endpoint as Svix returns it, with its lists in a stable order. */
export function webhookEndpointSettingsOf(endpoint: SvixEndpoint): WebhookEndpointSettings {
  return {
    url: endpoint.url,
    description: endpoint.description ?? '',
    filterTypes: [...(endpoint.filterTypes ?? [])].sort(),
    channels: [...(endpoint.channels ?? [])].sort(),
    rateLimit: endpoint.rateLimit ?? null,
    disabled: endpoint.disabled === true,
  };
}

export function webhookSecretFingerprint(secret: string): string {
  return createHash('sha256').update(secret).digest('hex').slice(0, 16);
}

/**
 * The audit log's memory of webhook endpoints, kept in the cache and never in the log: each endpoint's settings and a
 * fingerprint of its signing secret, so a change Svix reports can be told apart. The secret itself is read only to
 * fingerprint it, and is never kept, logged or recorded.
 */
export class WebhookEndpointStates {
  constructor(
    private readonly svix: NonNullable<SvixClient>,
    private readonly cache: StateCache
  ) {}

  /** The endpoint as Svix has it now, with its secret's fingerprint when `withSecret` is set. */
  async current(appId: string, endpointId: string, withSecret: boolean): Promise<WebhookEndpointState> {
    const [endpoint, secretFingerprint] = await Promise.all([
      this.svix.endpoint.get(appId, endpointId),
      withSecret ? this.secretFingerprintOf(appId, endpointId) : undefined,
    ]);

    return { settings: webhookEndpointSettingsOf(endpoint), ...(secretFingerprint ? { secretFingerprint } : {}) };
  }

  async load(endpointId: string): Promise<WebhookEndpointState | undefined> {
    const stored = await this.cache.get(stateKey(endpointId));

    return stored ? (JSON.parse(stored) as WebhookEndpointState) : undefined;
  }

  async save(endpointId: string, state: WebhookEndpointState): Promise<void> {
    await this.cache.set(stateKey(endpointId), JSON.stringify(state), { ttl: WEBHOOK_ENDPOINT_STATE_TTL_SECONDS });
  }

  async forget(endpointId: string): Promise<void> {
    await this.cache.del(stateKey(endpointId));
  }

  /**
   * Called when an app's portal opens, where people change its endpoints: keeps the state of each endpoint for
   * another while, and remembers the ones it has none for, such as endpoints made before audit logs were on, so the
   * first change made there can be told apart too.
   */
  async rememberApp(appId: string): Promise<void> {
    let iterator: string | undefined;

    for (let page = 0; page < MAX_ENDPOINT_PAGES; page += 1) {
      const {
        data: endpoints,
        iterator: next,
        done,
      } = await this.svix.endpoint.list(appId, {
        limit: ENDPOINTS_PER_PAGE,
        ...(iterator ? { iterator } : {}),
      });

      for (let index = 0; index < endpoints.length; index += PARALLEL_ENDPOINTS) {
        await Promise.all(
          endpoints.slice(index, index + PARALLEL_ENDPOINTS).map((endpoint) => this.remember(appId, endpoint))
        );
      }

      if (done || !next) {
        return;
      }

      iterator = next;
    }
  }

  /** Keeps what it knew of an endpoint for another while, or remembers it as it is now. */
  private async remember(appId: string, endpoint: SvixEndpoint & { id: string }): Promise<void> {
    const known = await this.load(endpoint.id);
    const secretFingerprint = known?.secretFingerprint ?? (await this.secretFingerprintOf(appId, endpoint.id));

    await this.save(endpoint.id, {
      ...(known ?? { settings: webhookEndpointSettingsOf(endpoint) }),
      secretFingerprint,
    });
  }

  private async secretFingerprintOf(appId: string, endpointId: string): Promise<string> {
    const { key } = await this.svix.endpoint.getSecret(appId, endpointId);

    return webhookSecretFingerprint(key);
  }
}

function stateKey(endpointId: string): string {
  return `audit_webhooks:endpoint_state:${endpointId}`;
}
