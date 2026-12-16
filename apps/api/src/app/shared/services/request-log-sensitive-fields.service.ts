import { Injectable } from '@nestjs/common';
import { SensitiveFieldsReader, type SensitiveFieldsScope } from '@novu/application-generic';
import { SensitiveFieldMatcher, UserSessionData } from '@novu/shared';

/**
 * The words Filter uses right now (`SensitiveFieldsReader`), as a matcher for the request logs the API writes and
 * reads: undefined outside Production, with Filter off, for an empty list and in Community. A failed read rejects, so
 * a caller never takes it for "no words" and stores values unfiltered.
 */
@Injectable()
export class RequestLogSensitiveFields {
  constructor(private readonly sensitiveFieldsReader: SensitiveFieldsReader) {}

  /** For the request a session made (guard, interceptor, exception filter); undefined without a session. */
  async forSession(user: UserSessionData | null | undefined): Promise<SensitiveFieldMatcher | undefined> {
    if (!user?.organizationId || !user.environmentId) {
      return undefined;
    }

    return this.sensitiveFieldsReader.getMatcher({
      organizationId: user.organizationId,
      environmentId: user.environmentId,
    });
  }

  /** For an environment's request logs, as a request log read does. */
  async forEnvironment(scope: SensitiveFieldsScope): Promise<SensitiveFieldMatcher | undefined> {
    return this.sensitiveFieldsReader.getMatcher(scope);
  }
}
