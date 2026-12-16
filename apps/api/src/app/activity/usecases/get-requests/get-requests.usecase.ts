import { BadRequestException, Injectable } from '@nestjs/common';
import { LogRepository, QueryBuilder, RequestLog, RequestLogRepository, Where } from '@novu/application-generic';
import { ActivityRetentionService } from '../../../shared/services/activity-retention.service';
import { RequestLogSensitiveFields } from '../../../shared/services/request-log-sensitive-fields.service';
import { GetRequestsResponseDto } from '../../dtos/get-requests.response.dto';
import { mapRequestLogToResponseDto } from '../../shared/mappers';
import { requestLogSelectColumns } from '../../shared/select.const';
import { GetRequestsCommand } from './get-requests.command';

function createdGteToIsoString(createdGte: number): string {
  const createdGteDate = new Date(createdGte);

  if (Number.isNaN(createdGteDate.getTime())) {
    throw new BadRequestException(
      `Invalid createdGte: ${createdGte}. Please provide a Unix timestamp in milliseconds.`
    );
  }

  return createdGteDate.toISOString();
}

/** LIKE reads `%`, `_` and `\` as special characters; escaped, the input matches as typed. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class GetRequests {
  constructor(
    private readonly requestLogRepository: RequestLogRepository,
    private readonly activityRetentionService: ActivityRetentionService,
    private readonly requestLogSensitiveFields: RequestLogSensitiveFields
  ) {}

  async execute(command: GetRequestsCommand): Promise<GetRequestsResponseDto> {
    const limit = command.limit || 10;
    const page = command.page || 0;
    const offset = page * limit;

    const createdAfter = await this.activityRetentionService.resolveAfter({
      organizationId: command.organizationId,
      after: command.createdGte ? createdGteToIsoString(command.createdGte) : undefined,
    });

    const { transactionId } = command;

    const query = this.buildQuery(command, createdAfter);

    // transaction_ids is indexed and holds each id of a bulk trigger, so a whole id is looked up there first.
    if (transactionId) {
      query.whereHas('transaction_ids', transactionId);
    }

    // The words once per call, not per row, for the note of what Filter replaced.
    const [firstPage, matcher] = await Promise.all([
      this.findPage(query.build(), limit, offset),
      this.requestLogSensitiveFields.forEnvironment({
        organizationId: command.organizationId,
        environmentId: command.environmentId,
      }),
    ]);
    let result = firstPage;

    // A partial id equals no element of transaction_ids; only then scan the stored ids for it.
    if (transactionId && result.total === 0) {
      const partialIdQuery = this.buildQuery(command, createdAfter).whereLike(
        'transaction_id',
        `%${escapeLikePattern(transactionId)}%`
      );
      result = await this.findPage(partialIdQuery.build(), limit, offset);
    }

    return {
      data: result.data.map((request) => mapRequestLogToResponseDto(request, matcher)),
      total: result.total,
      pageSize: limit,
      page,
    };
  }

  /** Every filter except the transaction id, which execute() applies in two passes. */
  private buildQuery(command: GetRequestsCommand, createdAfter: string | undefined): QueryBuilder<RequestLog> {
    const queryBuilder = new QueryBuilder<RequestLog>({
      environmentId: command.environmentId,
    });
    queryBuilder.whereEquals('organization_id', command.organizationId);

    if (command.statusCodes?.length) {
      queryBuilder.whereIn('status_code', command.statusCodes);
    }

    if (command.url) {
      queryBuilder.whereLike('url', `%${command.url}%`);
    }

    if (command.urlPattern) {
      queryBuilder.whereEquals('url_pattern', command.urlPattern);
    }

    if (command.endpoint) {
      queryBuilder.whereLike('url_pattern', `%${escapeLikePattern(command.endpoint)}%`);
    }

    if (command.method) {
      queryBuilder.whereEquals('method', command.method);
    }

    if (command.apiKeyLast4) {
      queryBuilder.whereEquals('api_key_last4', command.apiKeyLast4);
    }

    if (command.source) {
      queryBuilder.whereEquals('source', command.source);
    }

    if (createdAfter) {
      queryBuilder.whereGreaterThanOrEqual('created_at', LogRepository.formatDateTime64(new Date(createdAfter)));
    }

    return queryBuilder;
  }

  private async findPage(where: Where<RequestLog>, limit: number, offset: number) {
    const [{ data }, total] = await Promise.all([
      this.requestLogRepository.find({
        where,
        limit,
        offset,
        orderBy: 'created_at',
        orderDirection: 'DESC',
        select: requestLogSelectColumns,
      }),
      this.requestLogRepository.count({ where }),
    ]);

    return { data, total };
  }
}
