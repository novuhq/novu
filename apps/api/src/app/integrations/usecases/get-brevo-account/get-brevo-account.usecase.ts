import { Injectable } from '@nestjs/common';
import { CacheService, InstrumentUsecase, PinoLogger } from '@novu/application-generic';
import axios from 'axios';
import { assertProviderLookupLimit } from '../../utils/assert-provider-lookup-limit';
import { GetBrevoAccountCommand } from './get-brevo-account.command';

const BREVO_API_URL = 'https://api.brevo.com/v3';
const REQUEST_TIMEOUT_MS = 10_000;
/** Brevo's 401 for a valid key used from an address the account's Authorised IPs don't allow. */
const IP_BLOCKED_MESSAGE = /unrecogni[sz]ed IP|authori[sz]ed[_ ]ips/i;

/**
 * "unauthorized": Brevo refused the key: a wrong one, or an SMTP key, which only works for SMTP relay.
 * "ipBlocked": the key is valid, but the account only accepts API calls from its Authorised IPs.
 * "unreachable": Brevo didn't answer, so nothing is known about the key.
 */
export type GetBrevoAccountStatus = 'ok' | 'unauthorized' | 'ipBlocked' | 'unreachable';

export type BrevoAccount = {
  companyName?: string;
  email?: string;
  /** free, payAsYouGo or subscription: the account's email plan. */
  planType?: string;
};

export type BrevoSender = {
  email: string;
  name?: string;
};

export type GetBrevoAccountResult = {
  status: GetBrevoAccountStatus;
  account?: BrevoAccount;
  /** The account's active senders, the addresses Brevo lets it send from. */
  senders: BrevoSender[];
  /** False when the account answered but the senders couldn't be listed, so an empty list says nothing. */
  areSendersListed: boolean;
};

type AccountResponse = {
  companyName?: unknown;
  email?: unknown;
  plan?: { type?: unknown }[];
};

type SendersResponse = { senders?: { email?: unknown; name?: unknown; active?: unknown }[] };

/**
 * Reads what a Brevo API key can tell the connect form: the account it belongs to and the senders it may send from,
 * so the form can confirm the key and offer a sender instead of asking for one. The key is used for these two
 * requests only: it is not stored and not logged. Runs on a user action in the connect form, never on the send path.
 */
@Injectable()
export class GetBrevoAccount {
  constructor(
    private logger: PinoLogger,
    private cacheService: CacheService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  async execute(command: GetBrevoAccountCommand): Promise<GetBrevoAccountResult> {
    await assertProviderLookupLimit(this.cacheService, {
      keyPrefix: 'brevo-account-lookup',
      organizationId: command.organizationId,
      message: 'Too many Brevo lookups. Wait a minute and paste the key again.',
    });

    const headers = { Accept: 'application/json', 'api-key': command.apiKey.trim() };

    let account: BrevoAccount;
    try {
      const { data } = await axios.get<AccountResponse>(`${BREVO_API_URL}/account`, {
        headers,
        timeout: REQUEST_TIMEOUT_MS,
      });
      account = toAccount(data);
    } catch (error) {
      const status = toFailureStatus(error);
      this.logger.warn({ status }, 'Could not read the Brevo account');

      return { status, senders: [], areSendersListed: false };
    }

    // The senders are a convenience: without them the form still has the account and asks for the From address.
    const senders = await this.listSenders(headers);

    return { status: 'ok', account, senders: senders ?? [], areSendersListed: senders !== undefined };
  }

  /** The active senders, or undefined when Brevo didn't list them. */
  private async listSenders(headers: Record<string, string>): Promise<BrevoSender[] | undefined> {
    try {
      const { data } = await axios.get<SendersResponse>(`${BREVO_API_URL}/senders`, {
        headers,
        timeout: REQUEST_TIMEOUT_MS,
      });

      return toSenders(data);
    } catch (error) {
      this.logger.warn({ status: toFailureStatus(error) }, 'Could not list Brevo senders');

      return undefined;
    }
  }
}

function toFailureStatus(error: unknown): GetBrevoAccountStatus {
  if (!axios.isAxiosError(error)) return 'unreachable';
  if (error.response?.status !== 401) return 'unreachable';

  const message = (error.response.data as { message?: unknown } | undefined)?.message;

  return typeof message === 'string' && IP_BLOCKED_MESSAGE.test(message) ? 'ipBlocked' : 'unauthorized';
}

function toAccount(data: AccountResponse): BrevoAccount {
  const plans = Array.isArray(data?.plan) ? data.plan : [];
  // An account has an SMS plan next to its email plan.
  const emailPlan = plans.find((plan) => typeof plan?.type === 'string' && plan.type !== 'sms');

  return {
    companyName: typeof data?.companyName === 'string' && data.companyName ? data.companyName : undefined,
    email: typeof data?.email === 'string' && data.email ? data.email : undefined,
    planType: typeof emailPlan?.type === 'string' ? emailPlan.type : undefined,
  };
}

/** Active senders only, one per address. */
function toSenders(data: SendersResponse): BrevoSender[] {
  const senders = Array.isArray(data?.senders) ? data.senders : [];
  const byEmail = new Map<string, BrevoSender>();

  for (const sender of senders) {
    if (sender?.active !== true || typeof sender.email !== 'string') continue;

    const email = sender.email.trim().toLowerCase();
    if (!email || byEmail.has(email)) continue;

    const name = typeof sender.name === 'string' ? sender.name.trim() : '';
    byEmail.set(email, name ? { email, name } : { email });
  }

  return [...byEmail.values()];
}
