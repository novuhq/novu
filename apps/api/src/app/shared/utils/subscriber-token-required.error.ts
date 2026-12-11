import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { SUBSCRIBER_TOKEN_REQUIRED } from '@novu/application-generic';

export function subscriberTokenRequiredForSession(): ForbiddenException {
  return new ForbiddenException({ statusCode: 403, ...SUBSCRIBER_TOKEN_REQUIRED });
}

export function subscriberTokenRequiredForInboxSession(isDevelopmentMode: boolean): ForbiddenException {
  return new ForbiddenException({ statusCode: 403, ...SUBSCRIBER_TOKEN_REQUIRED, isDevelopmentMode });
}

export function subscriberTokenRequiredForBearer(): UnauthorizedException {
  return new UnauthorizedException({ statusCode: 401, ...SUBSCRIBER_TOKEN_REQUIRED });
}
