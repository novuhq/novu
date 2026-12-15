import { HttpException } from '@nestjs/common';
import { SubscriberTokenErrorEnum } from '@novu/application-generic';
import { SubscriberSessionAuthMethodEnum } from '@novu/shared';
import type { AccessLogFacts } from '../../shared/middleware/access-log-facts';
import { SubscriberSessionSourceEnum, sessionClientLabel } from '../../shared/utils/session-client';
import type { SubscriberSessionRequestDto } from '../dtos/subscriber-session-request.dto';
import type { SessionSignInFacts } from '../usecases/session/session.usecase';

const SUBSCRIBER_TOKEN_ERRORS: ReadonlySet<string> = new Set(Object.values(SubscriberTokenErrorEnum));

/**
 * Collects the access-line facts of one Inbox sign-in: the SDK from the request, the proof it presented, and what the
 * session use case reports as it goes. Never the token, the hash or the subscriber's id or profile.
 */
export class InboxSessionAccessFacts {
  private facts: AccessLogFacts;

  constructor(body: Pick<SubscriberSessionRequestDto, 'subscriberToken' | 'subscriberHash'>, clientVersion?: string) {
    this.facts = {
      sdk: sessionClientLabel(clientVersion, SubscriberSessionSourceEnum.INBOX),
      subscriberAuthMethod: presentedProof(body),
    };
  }

  readonly report = (facts: SessionSignInFacts): void => {
    this.facts = { ...this.facts, ...facts };
  };

  refused(error: unknown): void {
    this.facts = { ...this.facts, subscriberTokenError: subscriberTokenErrorOf(error) };
  }

  toAccessLogFacts(): AccessLogFacts {
    return this.facts;
  }
}

/** What a refused sign-in tried; a successful one is replaced by what the use case found (a wrong hash is `none`). */
function presentedProof({
  subscriberToken,
  subscriberHash,
}: Pick<SubscriberSessionRequestDto, 'subscriberToken' | 'subscriberHash'>): SubscriberSessionAuthMethodEnum {
  if (subscriberToken) return SubscriberSessionAuthMethodEnum.TOKEN;

  return subscriberHash ? SubscriberSessionAuthMethodEnum.HMAC : SubscriberSessionAuthMethodEnum.NONE;
}

function subscriberTokenErrorOf(error: unknown): SubscriberTokenErrorEnum | undefined {
  if (!(error instanceof HttpException)) return undefined;

  const body = error.getResponse();
  const code = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;

  return isSubscriberTokenError(code) ? code : undefined;
}

function isSubscriberTokenError(code: unknown): code is SubscriberTokenErrorEnum {
  return typeof code === 'string' && SUBSCRIBER_TOKEN_ERRORS.has(code);
}
