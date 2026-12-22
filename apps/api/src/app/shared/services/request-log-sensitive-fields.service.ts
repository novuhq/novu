import { Injectable } from '@nestjs/common';
import { PinoLogger, SensitiveFieldsReader, type SensitiveFieldsScope } from '@novu/application-generic';
import { SensitiveFieldMatcher, UserSessionData } from '@novu/shared';

/**
 * The words Filter uses right now (`SensitiveFieldsReader`), as a matcher for the request logs the API writes and
 * reads: undefined outside Production, with Filter off, for an empty list and in Community.
 */
@Injectable()
export class RequestLogSensitiveFields {
  constructor(
    private readonly sensitiveFieldsReader: SensitiveFieldsReader,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * For the log of a request a session made (guard, interceptor, exception filter); undefined without a session. A
   * failed read rejects, so a caller never takes it for "no words" and stores values unfiltered.
   */
  async forSession(user: UserSessionData | null | undefined): Promise<SensitiveFieldMatcher | undefined> {
    if (!user?.organizationId || !user.environmentId) {
      return undefined;
    }

    return this.sensitiveFieldsReader.getMatcher({
      organizationId: user.organizationId,
      environmentId: user.environmentId,
    });
  }

  /**
   * For the note of what Filter replaced in an environment's request logs, as a read returns them. The stored rows are
   * filtered already and the note only describes them, so a failed read is logged and leaves the note out rather than
   * failing the read.
   */
  async forNote(scope: SensitiveFieldsScope): Promise<SensitiveFieldMatcher | undefined> {
    try {
      return await this.sensitiveFieldsReader.getMatcher(scope);
    } catch (error) {
      this.logger.warn(
        { err: error, ...scope },
        'Failed to read the sensitive fields; request logs are returned without the filtered note'
      );

      return undefined;
    }
  }
}
