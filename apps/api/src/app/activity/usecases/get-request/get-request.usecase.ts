import { Injectable, NotFoundException } from '@nestjs/common';
import { QueryBuilder, RequestLog, RequestLogRepository, Trace, TraceLogRepository } from '@novu/application-generic';
import { subDays } from 'date-fns';
import { ActivityRetentionService } from '../../../shared/services/activity-retention.service';
import { RequestLogSensitiveFields } from '../../../shared/services/request-log-sensitive-fields.service';
import { GetRequestResponseDto, TraceResponseDto } from '../../dtos/get-request.response.dto';
import { mapRequestLogToResponseDto, mapTraceToResponseDto } from '../../shared/mappers';
import { requestLogSelectColumns, traceSelectColumns } from '../../shared/select.const';
import { GetRequestCommand } from './get-request.command';

const TRACE_AFTER_BUFFER_DAYS = 1;

@Injectable()
export class GetRequest {
  constructor(
    private readonly requestLogRepository: RequestLogRepository,
    private readonly traceLogRepository: TraceLogRepository,
    private readonly activityRetentionService: ActivityRetentionService,
    private readonly requestLogSensitiveFields: RequestLogSensitiveFields
  ) {}

  async execute(command: GetRequestCommand): Promise<GetRequestResponseDto> {
    const requestQueryBuilder = new QueryBuilder<RequestLog>({
      environmentId: command.environmentId,
    });
    requestQueryBuilder.whereEquals('id', command.requestId);
    requestQueryBuilder.whereEquals('organization_id', command.organizationId);

    const [request, matcher] = await Promise.all([
      this.requestLogRepository.findOne({
        where: requestQueryBuilder.build(),
        select: requestLogSelectColumns,
      }),
      this.requestLogSensitiveFields.forEnvironment({
        organizationId: command.organizationId,
        environmentId: command.environmentId,
      }),
    ]);

    if (!request?.data) {
      throw new NotFoundException(`Request with requestId ${command.requestId} not found`);
    }

    const requestCreatedAt = new Date(`${request.data.created_at} UTC`);

    await this.activityRetentionService.assertWithinRetention({
      organizationId: command.organizationId,
      createdAt: requestCreatedAt,
    });

    const traceQueryBuilder = new QueryBuilder<Trace>({
      environmentId: command.environmentId,
    });
    traceQueryBuilder.whereEquals('entity_id', command.requestId);
    traceQueryBuilder.whereEquals('entity_type', 'request');
    traceQueryBuilder.whereEquals('organization_id', command.organizationId);

    // Traces for a request can never pre-date the request itself; bound the scan
    // by the request's creation time (with a buffer for clock skew) so ClickHouse
    // can prune partitions and skip granules on the `toDate(created_at)` sort key.
    if (request.data.created_at) {
      traceQueryBuilder.whereGreaterThanOrEqual('created_at', subDays(requestCreatedAt, TRACE_AFTER_BUFFER_DAYS));
    }

    const traceResult = await this.traceLogRepository.find({
      where: traceQueryBuilder.build(),
      orderBy: 'created_at',
      orderDirection: 'ASC',
      select: traceSelectColumns,
    });

    const mappedTraces: TraceResponseDto[] = traceResult.data.map((trace) =>
      mapTraceToResponseDto({
        id: trace.id,
        createdAt: trace.created_at,
        eventType: trace.event_type,
        title: trace.title,
        message: trace.message ?? '',
        rawData: command.includeRawTraces ? (trace.raw_data ?? '') : '',
        status: trace.status,
        entityType: trace.entity_type,
        entityId: trace.entity_id,
        organizationId: trace.organization_id,
        environmentId: trace.environment_id,
        userId: trace.user_id ?? '',
        externalSubscriberId: trace.external_subscriber_id ?? '',
        subscriberId: trace.subscriber_id ?? '',
      })
    );

    return {
      request: mapRequestLogToResponseDto(request.data, matcher),
      traces: mappedTraces,
    };
  }
}
