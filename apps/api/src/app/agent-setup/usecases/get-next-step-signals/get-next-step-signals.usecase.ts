import { Injectable } from '@nestjs/common';
import { PinoLogger, QueryBuilder, type RequestLog, RequestLogRepository } from '@novu/application-generic';
import { ApiAuthSchemeEnum } from '@novu/shared';
import type { NextStepSignalsResponseDto } from '../../dtos/next-step-signals.dto';
import { GetNextStepSignalsCommand } from './get-next-step-signals.command';

/** The routes that trigger a workflow, as the request log stores them. */
const TRIGGER_ROUTES = ['/v1/events/trigger', '/v1/events/trigger/bulk', '/v1/events/trigger/broadcast'];

const ACCEPTED_STATUS_CODES = [200, 201];

/**
 * What Novu knows about the steps after the first notification that leave no trace in its own data. It reads the
 * request log the API already keeps, so nothing is added to the trigger path.
 */
@Injectable()
export class GetNextStepSignals {
  constructor(
    private readonly requestLogRepository: RequestLogRepository,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: GetNextStepSignalsCommand): Promise<NextStepSignalsResponseDto> {
    return { triggeredWithSecretKey: await this.hasTriggerWithSecretKey(command) };
  }

  /**
   * A trigger the environment's secret key made and the API accepted. The dashboard's own test sends use the user's
   * session, so they do not count. A trigger the Novu CLI sent with the key does count: the log does not tell it
   * from the user's backend. The log keeps a request for the organization's retention time, so an old trigger stops
   * counting when its row expires.
   */
  private async hasTriggerWithSecretKey(command: GetNextStepSignalsCommand): Promise<boolean> {
    const where = new QueryBuilder<RequestLog>({ environmentId: command.environmentId })
      .whereEquals('organization_id', command.organizationId)
      .whereEquals('auth_type', ApiAuthSchemeEnum.API_KEY)
      .whereIn('url_pattern', TRIGGER_ROUTES)
      .whereIn('status_code', ACCEPTED_STATUS_CODES)
      .build();

    try {
      const { data } = await this.requestLogRepository.find({ where, limit: 1, select: ['id'] });

      return data.length > 0;
    } catch (err) {
      // Without the log the step shows as not done. The screen still works, so the read does not fail the request.
      this.logger.warn({ err }, 'Failed to read the request log for the next step signals');

      return false;
    }
  }
}
