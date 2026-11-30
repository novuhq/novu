import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { CacheService, InstrumentUsecase, PinoLogger } from '@novu/application-generic';
import axios from 'axios';
import { GetPostmarkServerCommand } from './get-postmark-server.command';

const POSTMARK_API_URL = 'https://api.postmarkapp.com';
const REQUEST_TIMEOUT_MS = 10_000;
/** Recent mail to read sender addresses from: enough to find an app's few senders, one page of Postmark's. */
const RECENT_MESSAGES = 100;
/** Postmark's code for a token that isn't a server token: a wrong one, or an account token. */
const INVALID_TOKEN_ERROR_CODE = 10;
/**
 * Lookups one organization may make per window. The form asks once per pasted token, so this is far above real use
 * and only stops a script from sending Postmark unbounded requests from Novu's servers. Dashboard routes skip the
 * API rate limiter, so the route keeps its own.
 */
const LOOKUPS_PER_WINDOW = 30;
const LOOKUP_WINDOW_SECONDS = 60;

export type GetPostmarkServerStatus = 'ok' | 'unauthorized' | 'unreachable';

export type PostmarkServer = {
  name: string;
  /** "Sandbox" servers accept mail but never deliver it. */
  deliveryType: 'Live' | 'Sandbox';
  /** The server's page in Postmark. */
  serverLink?: string;
  trackOpens: boolean;
  /** Postmark's link tracking setting: None, HtmlAndText, HtmlOnly or TextOnly. */
  trackLinks: string;
};

export type PostmarkSender = {
  email: string;
  name?: string;
};

export type GetPostmarkServerResult = {
  /**
   * "unauthorized": Postmark refused the token. It is wrong, or an account token, which can't send.
   * "unreachable": Postmark didn't answer, so nothing is known about the token.
   */
  status: GetPostmarkServerStatus;
  server?: PostmarkServer;
  /** The From addresses the server sent from lately, most used first: Postmark accepted them, so they are verified. */
  senders: PostmarkSender[];
};

type ServerResponse = {
  Name?: unknown;
  DeliveryType?: unknown;
  ServerLink?: unknown;
  TrackOpens?: unknown;
  TrackLinks?: unknown;
};

type OutboundMessagesResponse = { Messages?: { From?: unknown }[] };

/**
 * Reads what a Postmark server token can tell the connect form: the server it belongs to, whether it delivers mail,
 * and the From addresses it already sends from, so the form can confirm the token and offer a sender instead of
 * asking for one. The token is used for these two requests only: it is not stored and not logged. Runs on a user
 * action in the connect form, never on the send path.
 */
@Injectable()
export class GetPostmarkServer {
  constructor(
    private logger: PinoLogger,
    private cacheService: CacheService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  async execute(command: GetPostmarkServerCommand): Promise<GetPostmarkServerResult> {
    await this.assertWithinLimit(command.organizationId);

    const headers = { Accept: 'application/json', 'X-Postmark-Server-Token': command.apiKey.trim() };

    let server: PostmarkServer;
    try {
      const { data } = await axios.get<ServerResponse>(`${POSTMARK_API_URL}/server`, {
        headers,
        timeout: REQUEST_TIMEOUT_MS,
      });
      server = toServer(data);
    } catch (error) {
      const status = this.toFailureStatus(error);
      this.logger.warn({ status }, 'Could not read the Postmark server');

      return { status, senders: [] };
    }

    // The senders are a convenience: without them the form still has the server and asks for the From address.
    const senders = await this.listRecentSenders(headers);

    return { status: 'ok', server, senders };
  }

  /** A fixed window per organization. Without a cache it lets the lookup through, as the rest of CacheService does. */
  private async assertWithinLimit(organizationId: string): Promise<void> {
    const window = Math.floor(Date.now() / (LOOKUP_WINDOW_SECONDS * 1000));
    const key = `postmark-server-lookup:${organizationId}:${window}`;
    // No jitter: CacheService varies TTLs by default, and a counter gone before its minute ends would allow 30 more.
    const started = await this.cacheService.setIfNotExist(key, '1', { ttl: LOOKUP_WINDOW_SECONDS, jitter: false });
    if (started) return;
    if (started === undefined) return;

    const count = await this.cacheService.incrIfExistsAtomic(key);
    if (count !== null && count > LOOKUPS_PER_WINDOW) {
      throw new HttpException(
        'Too many Postmark lookups. Wait a minute and paste the token again.',
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  private async listRecentSenders(headers: Record<string, string>): Promise<PostmarkSender[]> {
    try {
      const { data } = await axios.get<OutboundMessagesResponse>(`${POSTMARK_API_URL}/messages/outbound`, {
        headers,
        params: { count: RECENT_MESSAGES, offset: 0 },
        timeout: REQUEST_TIMEOUT_MS,
      });
      const messages = Array.isArray(data?.Messages) ? data.Messages : [];

      return rankSenders(messages.flatMap((message) => (typeof message.From === 'string' ? [message.From] : [])));
    } catch (error) {
      this.logger.warn({ status: this.toFailureStatus(error) }, 'Could not list recent Postmark senders');

      return [];
    }
  }

  private toFailureStatus(error: unknown): GetPostmarkServerStatus {
    if (!axios.isAxiosError(error)) return 'unreachable';

    const httpStatus = error.response?.status;
    const errorCode = (error.response?.data as { ErrorCode?: unknown } | undefined)?.ErrorCode;

    return httpStatus === 401 || errorCode === INVALID_TOKEN_ERROR_CODE ? 'unauthorized' : 'unreachable';
  }
}

function toServer(data: ServerResponse): PostmarkServer {
  return {
    name: typeof data?.Name === 'string' ? data.Name : 'Postmark server',
    deliveryType: data?.DeliveryType === 'Sandbox' ? 'Sandbox' : 'Live',
    serverLink:
      typeof data?.ServerLink === 'string' && data.ServerLink.startsWith('https://') ? data.ServerLink : undefined,
    trackOpens: data?.TrackOpens === true,
    trackLinks: typeof data?.TrackLinks === 'string' ? data.TrackLinks : 'None',
  };
}

/** `"Acme" <hello@acme.com>`, `Acme <hello@acme.com>` or `hello@acme.com`. */
export function parseFromAddress(from: string): PostmarkSender | undefined {
  const match = from.trim().match(/^(?:"?([^"<]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>$/);
  const email = (match ? match[2] : from.trim()).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return undefined;

  const name = match?.[1]?.trim();

  return name ? { email, name } : { email };
}

/** One entry per address, most used first, named by the name it was last sent with. */
function rankSenders(fromValues: string[]): PostmarkSender[] {
  const byEmail = new Map<string, { sender: PostmarkSender; count: number }>();

  for (const from of fromValues) {
    const sender = parseFromAddress(from);
    if (!sender) continue;

    const entry = byEmail.get(sender.email);
    if (entry) {
      entry.count += 1;
      if (!entry.sender.name && sender.name) entry.sender.name = sender.name;
    } else {
      byEmail.set(sender.email, { sender, count: 1 });
    }
  }

  return [...byEmail.values()].sort((a, b) => b.count - a.count).map((entry) => entry.sender);
}
