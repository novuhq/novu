import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { CacheService, InstrumentUsecase, PinoLogger } from '@novu/application-generic';
import axios from 'axios';
import { ListMailgunDomainsCommand } from './list-mailgun-domains.command';

export type MailgunRegion = 'us' | 'eu';

/** Mailgun keeps each region's domains behind that region's API, and one key works on both. */
export const MAILGUN_REGION_BASE_URLS: Record<MailgunRegion, string> = {
  us: 'https://api.mailgun.net',
  eu: 'https://api.eu.mailgun.net',
};

export type MailgunDomain = {
  name: string;
  /** Mailgun's verification state, e.g. "active" or "unverified". */
  state: string;
  isSandbox: boolean;
  region: MailgunRegion;
};

export type ListMailgunDomainsStatus = 'ok' | 'unauthorized' | 'unreachable';

export type ListMailgunDomainsResult = {
  /**
   * "unauthorized": Mailgun refused the key in both regions. It is wrong, or a domain's sending key, which sends
   * but can't list domains. "unreachable": Mailgun didn't answer, so nothing is known about the key.
   */
  status: ListMailgunDomainsStatus;
  domains: MailgunDomain[];
};

type RegionOutcome = { status: ListMailgunDomainsStatus; domains: MailgunDomain[] };

type MailgunDomainItem = { name?: unknown; state?: unknown; type?: unknown; is_disabled?: unknown };

const REQUEST_TIMEOUT_MS = 10_000;
/** Mailgun's own cap for one page; an account with more picks from the first thousand or types the name. */
const PAGE_SIZE = 1000;
/**
 * Lookups one organization may make per window. The form asks once per pasted key, so this is far above real use
 * and only stops a script from sending Mailgun unbounded requests from Novu's servers. Dashboard routes skip the
 * API rate limiter, so the route keeps its own.
 */
const LOOKUPS_PER_WINDOW = 30;
const LOOKUP_WINDOW_SECONDS = 60;

/**
 * Lists the sending domains a Mailgun API key can see, with the region each lives in, so the connect form can
 * offer them instead of asking for the domain and base URL. The key is used for these two requests only: it is
 * not stored and not logged. Runs on a user action in the connect form, never on the send path.
 */
@Injectable()
export class ListMailgunDomains {
  constructor(
    private logger: PinoLogger,
    private cacheService: CacheService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  async execute(command: ListMailgunDomainsCommand): Promise<ListMailgunDomainsResult> {
    await this.assertWithinLimit(command.organizationId);

    const apiKey = command.apiKey.trim();
    const outcomes = await Promise.all([this.listRegion('us', apiKey), this.listRegion('eu', apiKey)]);
    const answered = outcomes.filter((outcome) => outcome.status === 'ok');

    if (answered.length === 0) {
      const isRefused = outcomes.every((outcome) => outcome.status === 'unauthorized');

      return { status: isRefused ? 'unauthorized' : 'unreachable', domains: [] };
    }

    const domains = answered
      .flatMap((outcome) => outcome.domains)
      // Verified domains first: they are the ones that can send.
      .sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active') || a.name.localeCompare(b.name));

    return { status: 'ok', domains };
  }

  /** A fixed window per organization. Without a cache it lets the lookup through, as the rest of CacheService does. */
  private async assertWithinLimit(organizationId: string): Promise<void> {
    const window = Math.floor(Date.now() / (LOOKUP_WINDOW_SECONDS * 1000));
    const key = `mailgun-domains-lookup:${organizationId}:${window}`;
    // No jitter: a key that expired early would hand the same minute a second allowance.
    const started = await this.cacheService.setIfNotExist(key, '1', { ttl: LOOKUP_WINDOW_SECONDS, jitter: false });
    if (started) return;
    if (started === undefined) return;

    const count = await this.cacheService.incrIfExistsAtomic(key);
    if (count !== null && count > LOOKUPS_PER_WINDOW) {
      throw new HttpException(
        'Too many Mailgun lookups. Wait a minute and paste the key again.',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  private async listRegion(region: MailgunRegion, apiKey: string): Promise<RegionOutcome> {
    try {
      const response = await axios.get<{ items?: MailgunDomainItem[] }>(
        `${MAILGUN_REGION_BASE_URLS[region]}/v4/domains`,
        {
          auth: { username: 'api', password: apiKey },
          params: { limit: PAGE_SIZE },
          timeout: REQUEST_TIMEOUT_MS,
        }
      );
      const items = Array.isArray(response.data?.items) ? response.data.items : [];

      return {
        status: 'ok',
        // Only the fields the form shows: Mailgun's answer also holds each domain's SMTP password.
        domains: items.flatMap((item) =>
          typeof item.name === 'string' && item.is_disabled !== true
            ? [
                {
                  name: item.name,
                  state: typeof item.state === 'string' ? item.state : 'unknown',
                  isSandbox: item.type === 'sandbox',
                  region,
                },
              ]
            : []
        ),
      };
    } catch (error) {
      const httpStatus = axios.isAxiosError(error) ? error.response?.status : undefined;
      const status = httpStatus === 401 || httpStatus === 403 ? 'unauthorized' : 'unreachable';
      // The error object carries the request, with the key in it, so only the outcome is logged.
      this.logger.warn({ region, httpStatus, status }, 'Could not list Mailgun domains');

      return { status, domains: [] };
    }
  }
}
