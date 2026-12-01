import { ForbiddenException, UnauthorizedException } from '@nestjs/common';

const BODY = {
  message:
    'This environment requires signed subscriber tokens. Sign the session with a subscriber token (tokenEndpoint or getToken).',
  error: 'subscriber_token_required',
};

/** 403 when a session without a token is asked for, 401 when a bearer without one is presented. */
export function subscriberTokenRequiredError(statusCode: 401 | 403): ForbiddenException | UnauthorizedException {
  return statusCode === 403
    ? new ForbiddenException({ statusCode, ...BODY })
    : new UnauthorizedException({ statusCode, ...BODY });
}
