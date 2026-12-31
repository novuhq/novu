import { forwardRef, Inject, Injectable } from '@nestjs/common';
import {
  EnvironmentRepository,
  JobEntity,
  JobRepository,
  MessageRepository,
  StepFilter,
  SubscriberEntity,
  SubscriberRepository,
} from '@novu/dal';
import {
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  FeatureFlagsKeysEnum,
  FILTER_TO_LABEL,
  FieldLogicalOperatorEnum,
  FieldOperatorEnum,
  FilterParts,
  FilterPartTypeEnum,
  ICondition,
  IOnlineInLastFilterPart,
  IPreviousStepFilterPart,
  IRealtimeOnlineFilterPart,
  IWebhookFilterPart,
  PreviousStepTypeEnum,
  TimeOperatorEnum,
} from '@novu/shared';
import { safeOutboundJsonRequest } from '@novu/shared/utils/safe-outbound-http';
import { assertSafeOutboundUrl, SsrfBlockedError } from '@novu/shared/utils/ssrf-url-validation';
import { differenceInDays, differenceInHours, differenceInMinutes, parseISO } from 'date-fns';
import { get as lodashGet } from 'lodash';
import { decryptApiKey } from '../../encryption';
import { PinoLogger } from '../../logging';
import { buildSubscriberKey, CachedResponse, FeatureFlagsService, isMissingEntity } from '../../services';
import {
  createHash,
  createWebhookFilterError,
  Filter,
  FilterProcessingDetails,
  IFilterVariables,
  PlatformException,
  shouldPropagateWebhookFilterFailure,
  WEBHOOK_FILTER_ERROR_CODE,
  WEBHOOK_FILTER_REQUEST_FAILED_DATA,
  WEBHOOK_FILTER_SSRF_BLOCKED_DATA,
} from '../../utils';
import { CompileTemplate, HandlebarsDisabledException } from '../compile-template';
import { CreateExecutionDetails, CreateExecutionDetailsCommand, DetailEnum } from '../create-execution-details';
import { ConditionsFilterCommand } from './conditions-filter.command';

export interface IConditionsFilterResponse {
  passed: boolean;
  conditions: ICondition[];
  variables: IFilterVariables;
}

@Injectable()
export class ConditionsFilter extends Filter {
  constructor(
    private subscriberRepository: SubscriberRepository,
    private messageRepository: MessageRepository,
    private jobRepository: JobRepository,
    private environmentRepository: EnvironmentRepository,
    @Inject(forwardRef(() => CreateExecutionDetails))
    private createExecutionDetails: CreateExecutionDetails,
    private compileTemplate: CompileTemplate,
    private featureFlagsService: FeatureFlagsService,
    private logger: PinoLogger
  ) {
    super();
    this.logger?.setContext(this.constructor.name);
  }

  public async filter(command: ConditionsFilterCommand): Promise<IConditionsFilterResponse> {
    const { variables } = command;
    const filters = this.extractFilters(command);

    if (!filters || !Array.isArray(filters) || filters.length === 0) {
      return {
        passed: true,
        conditions: [],
        variables,
      };
    }

    const details: FilterProcessingDetails[] = [];

    const foundFilter = await this.findAsync(filters, async (filter) => {
      const filterProcessingDetails = new FilterProcessingDetails();
      filterProcessingDetails.addFilter(filter, variables);

      const { children } = filter;
      const noRules = !children || (Array.isArray(children) && children.length === 0);
      if (noRules) {
        return true;
      }

      const singleRule = !children || (Array.isArray(children) && children.length === 1);
      if (singleRule) {
        const result = await this.processFilter(variables, children[0], command, filterProcessingDetails);

        details.push(filterProcessingDetails);

        return result;
      }

      const result = await this.handleGroupFilters(filter, variables, command, filterProcessingDetails);

      details.push(filterProcessingDetails);

      return result;
    });

    const conditions = details
      .map((detail) => detail.toObject().conditions)
      .reduce((conditionsArray, collection) => [...collection, ...conditionsArray], []);

    return {
      passed: !!foundFilter,
      conditions,
      variables,
    };
  }

  private extractFilters(command: ConditionsFilterCommand) {
    return command.filters?.length ? command.filters : command.step?.filters?.length ? command.step.filters : [];
  }

  public static sumFilters(
    summary: {
      filters: string[];
      failedFilters: string[];
      passedFilters: string[];
    },
    condition: ICondition
  ) {
    let type: string = condition.filter?.toLowerCase();

    if (condition.filter === FILTER_TO_LABEL.isOnline || condition.filter === FILTER_TO_LABEL.isOnlineInLast) {
      type = 'online';
    }

    return Filter.sumFilters(summary, condition, type);
  }

  private async processPreviousStep(
    filter: IPreviousStepFilterPart,
    command: ConditionsFilterCommand,
    filterProcessingDetails: FilterProcessingDetails
  ): Promise<boolean> {
    const job = await this.jobRepository.findOne({
      transactionId: command.job.transactionId,
      _subscriberId: command.job._subscriberId,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      'step.uuid': filter.step,
    });

    if (!job) {
      return true;
    }

    const message = await this.messageRepository.findOne({
      _jobId: job._id,
      _environmentId: command.environmentId,
      _subscriberId: command.job._subscriberId,
      transactionId: command.job.transactionId,
    });

    if (!message) {
      return true;
    }

    const label = FILTER_TO_LABEL[filter.on];
    const field = filter.stepType;
    const expected = 'true';
    const operator = FieldOperatorEnum.EQUAL;

    const value = [PreviousStepTypeEnum.SEEN, PreviousStepTypeEnum.UNSEEN].includes(filter.stepType)
      ? message.seen
      : message.read;
    const passed = [PreviousStepTypeEnum.UNREAD, PreviousStepTypeEnum.UNSEEN].includes(filter.stepType)
      ? value === false
      : value;

    filterProcessingDetails.addCondition({
      filter: label,
      field,
      expected,
      actual: `${passed}`,
      operator,
      passed,
    });

    return passed;
  }

  private async processIsOnline(
    filter: IRealtimeOnlineFilterPart | IOnlineInLastFilterPart,
    command: ConditionsFilterCommand,
    filterProcessingDetails: FilterProcessingDetails
  ): Promise<boolean> {
    const subscriber = await this.getSubscriberBySubscriberId({
      subscriberId: command.job.subscriberId,
      _environmentId: command.environmentId,
    });

    const hasNoOnlineFieldsSet =
      typeof subscriber?.isOnline === 'undefined' && typeof subscriber?.lastOnlineAt === 'undefined';
    const isOnlineString = `${subscriber?.isOnline ?? ''}`;
    const lastOnlineAtString = `${subscriber?.lastOnlineAt ?? ''}`;
    // the old subscriber created before the is online functionality should not be processed
    if (hasNoOnlineFieldsSet) {
      filterProcessingDetails.addCondition({
        filter: FILTER_TO_LABEL[filter.on],
        field: 'isOnline',
        expected: `${filter.value}`,
        actual: `${filter.on === FilterPartTypeEnum.IS_ONLINE ? isOnlineString : lastOnlineAtString}`,
        operator: filter.on === FilterPartTypeEnum.IS_ONLINE ? FieldOperatorEnum.EQUAL : filter.timeOperator,
        passed: false,
      });

      return false;
    }

    const isOnlineMatch = subscriber?.isOnline === filter.value;
    if (filter.on === FilterPartTypeEnum.IS_ONLINE) {
      filterProcessingDetails.addCondition({
        filter: FILTER_TO_LABEL[filter.on],
        field: 'isOnline',
        expected: `${filter.value}`,
        actual: isOnlineString,
        operator: FieldOperatorEnum.EQUAL,
        passed: isOnlineMatch,
      });

      return isOnlineMatch;
    }

    const currentDate = new Date();
    const lastOnlineAt = subscriber?.lastOnlineAt ? parseISO(subscriber?.lastOnlineAt) : new Date();
    const diff = differenceIn(currentDate, lastOnlineAt, filter.timeOperator);
    const result = subscriber?.isOnline || (!subscriber?.isOnline && diff >= 0 && diff <= filter.value);

    filterProcessingDetails.addCondition({
      filter: FILTER_TO_LABEL[filter.on],
      field: subscriber?.isOnline ? 'isOnline' : 'lastOnlineAt',
      expected: subscriber?.isOnline ? 'true' : `${filter.value}`,
      actual: `${subscriber?.isOnline ? 'true' : diff}`,
      operator: filter.timeOperator,
      passed: result,
    });

    return result;
  }

  private async getWebhookResponse(
    child: IWebhookFilterPart,
    variables: IFilterVariables,
    command: ConditionsFilterCommand
  ): Promise<Record<string, unknown> | undefined> {
    if (!child.webhookUrl) return undefined;

    const payload = await this.buildPayload(variables, command);

    // Validate the URL syntax before any HMAC is built; the connect-time guard
    // and redirect re-validation happen inside safeOutboundJsonRequest.
    try {
      assertSafeOutboundUrl(child.webhookUrl);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw createWebhookFilterError({
          code: WEBHOOK_FILTER_ERROR_CODE.SSRF_BLOCKED,
          message: err.message,
          data: WEBHOOK_FILTER_SSRF_BLOCKED_DATA,
        });
      }
      throw err;
    }

    const hmac = await this.buildHmac(command);
    const headers: Record<string, string> = {};
    if (hmac) {
      headers['nv-hmac-256'] = hmac;
    }

    try {
      const response = await safeOutboundJsonRequest<Record<string, unknown>>({
        url: child.webhookUrl,
        method: 'POST',
        headers,
        body: payload,
      });

      await this.maybeLogWebhookFilterResponse(command, child, response);

      return response.body;
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw createWebhookFilterError({
          code: WEBHOOK_FILTER_ERROR_CODE.SSRF_BLOCKED,
          message: err.message,
          data: WEBHOOK_FILTER_SSRF_BLOCKED_DATA,
        });
      }
      const message = err instanceof Error ? err.message : String(err);
      throw createWebhookFilterError({
        code: WEBHOOK_FILTER_ERROR_CODE.REQUEST_FAILED,
        message,
        data: WEBHOOK_FILTER_REQUEST_FAILED_DATA,
      });
    }
  }

  /**
   * Best-effort pino log for webhook filter diagnostics. Gated by the same flag
   * as step-condition evaluation execution details. Logs only the HTTP status and
   * the type of the field value used by the filter comparison — never the value or
   * the response body, which may contain subscriber PII or credentials.
   */
  private async maybeLogWebhookFilterResponse(
    command: ConditionsFilterCommand,
    child: IWebhookFilterPart,
    response: { statusCode: number; statusMessage: string; body: Record<string, unknown> | undefined }
  ): Promise<void> {
    try {
      const isEnabled = await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_STEP_CONDITIONS_EVALUATION_TRACE_ENABLED,
        defaultValue: false,
        organization: { _id: command.organizationId },
        environment: { _id: command.environmentId },
      });

      if (!isEnabled) {
        return;
      }

      this.logger.info(
        {
          statusCode: response.statusCode,
          statusMessage: response.statusMessage,
          field: child.field,
          fieldValueType: typeof lodashGet(response.body, child.field),
          jobId: command.job?._id,
          transactionId: command.job?.transactionId,
        },
        'Webhook filter POST response'
      );
    } catch {
      // Logging must never break filter evaluation.
    }
  }

  private async buildHmac(command: ConditionsFilterCommand): Promise<string | null> {
    if (process.env.NODE_ENV === 'test') return null;

    const environment = await this.environmentRepository.findOne({
      _id: command.environmentId,
      _organizationId: command.organizationId,
    });
    if (!environment) throw new PlatformException('Environment is not found');

    const apiKey = environment.apiKeys[0]?.key;
    const decryptedKey = apiKey ? decryptApiKey(apiKey) : null;

    if (!decryptedKey || !command.environmentId) {
      return null;
    }

    return createHash(decryptedKey, command.environmentId);
  }

  private async buildPayload(variables: IFilterVariables, command: ConditionsFilterCommand) {
    if (process.env.NODE_ENV === 'test') return variables;

    const payload: Partial<{
      subscriber: SubscriberEntity | null;
      payload: Record<string, unknown>;
      identifier: string;
      channel: string;
      providerId: string;
    }> = {};

    if (variables.subscriber) {
      payload.subscriber = variables.subscriber;
    } else {
      payload.subscriber = await this.subscriberRepository.findBySubscriberId(
        command.environmentId,
        command.job.subscriberId
      );
    }

    if (variables.payload) {
      payload.payload = variables.payload;
    }

    payload.identifier = command.job.identifier;
    payload.channel = command.job.type;

    if (command.job.providerId) {
      payload.providerId = command.job.providerId;
    }

    return payload;
  }

  private async processFilter(
    variables: IFilterVariables,
    child: FilterParts,
    command: ConditionsFilterCommand,
    filterProcessingDetails: FilterProcessingDetails
  ): Promise<boolean> {
    try {
      let passed = false;

      if (child.on === FilterPartTypeEnum.WEBHOOK) {
        if (process.env.NODE_ENV === 'test') return true;
        child.value = await this.compileFilter(child.value, variables, command);
        const res = await this.getWebhookResponse(child, variables, command);
        passed = this.processFilterEquality({ payload: undefined, webhook: res }, child, filterProcessingDetails);
      }

      if (
        child.on === FilterPartTypeEnum.TENANT ||
        child.on === FilterPartTypeEnum.PAYLOAD ||
        child.on === FilterPartTypeEnum.SUBSCRIBER
      ) {
        child.value = await this.compileFilter(child.value, variables, command);

        passed = this.processFilterEquality(variables, child, filterProcessingDetails);
      }

      if (child.on === FilterPartTypeEnum.IS_ONLINE || child.on === FilterPartTypeEnum.IS_ONLINE_IN_LAST) {
        passed = await this.processIsOnline(child, command, filterProcessingDetails);
      }

      if (child.on === FilterPartTypeEnum.PREVIOUS_STEP) {
        passed = await this.processPreviousStep(child, command, filterProcessingDetails);
      }

      return passed;
    } catch (error) {
      if (shouldPropagateWebhookFilterFailure(error)) {
        throw error;
      }

      await this.recordFilterEvaluationError(error, child, command, filterProcessingDetails);

      return false;
    }
  }

  private async recordFilterEvaluationError(
    error: unknown,
    child: FilterParts,
    command: ConditionsFilterCommand,
    filterProcessingDetails: FilterProcessingDetails
  ): Promise<void> {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const field = 'field' in child ? child.field : '';
    const operator = 'operator' in child ? child.operator : FieldOperatorEnum.EQUAL;
    const expected = 'value' in child ? `${child.value ?? ''}` : '';

    filterProcessingDetails.addCondition({
      filter: FILTER_TO_LABEL[child.on],
      field,
      expected,
      actual: errorMessage,
      operator,
      passed: false,
    });

    try {
      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.PROCESSING_STEP_FILTER_ERROR,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({ error: errorMessage, filterOn: child.on, field }),
        })
      );
    } catch {
      // Execution detail logging is best-effort; the filter still fails closed.
    }
  }
  private async handleGroupFilters(
    filter: StepFilter,
    variables: IFilterVariables,
    command: ConditionsFilterCommand,
    filterProcessingDetails: FilterProcessingDetails
  ): Promise<boolean> {
    if (filter.value === FieldLogicalOperatorEnum.OR) {
      return await this.handleOrFilters(filter, variables, command, filterProcessingDetails);
    }

    if (filter.value === FieldLogicalOperatorEnum.AND) {
      return await this.handleAndFilters(filter, variables, command, filterProcessingDetails);
    }

    return false;
  }

  private async handleAndFilters(
    filter: StepFilter,
    variables: IFilterVariables,
    command: ConditionsFilterCommand,
    filterProcessingDetails: FilterProcessingDetails
  ): Promise<boolean> {
    const { webhookFilters, otherFilters } = this.splitFilters(filter);

    const matchedOtherFilters = await this.filterAsync(otherFilters, (i) =>
      this.processFilter(variables, i, command, filterProcessingDetails)
    );
    if (otherFilters.length !== matchedOtherFilters.length) {
      return false;
    }

    const matchedWebhookFilters = await this.filterAsync(webhookFilters, (i) =>
      this.processFilter(variables, i, command, filterProcessingDetails)
    );

    return matchedWebhookFilters.length === webhookFilters.length;
  }

  private splitFilters(filter: StepFilter) {
    const webhookFilters = filter.children.filter((childFilter) => childFilter.on === 'webhook');

    const otherFilters = filter.children.filter((childFilter) => childFilter.on !== 'webhook');

    return { webhookFilters, otherFilters };
  }

  private async handleOrFilters(
    filter: StepFilter,
    variables: IFilterVariables,
    command: ConditionsFilterCommand,
    filterProcessingDetails: FilterProcessingDetails
  ): Promise<boolean> {
    const { webhookFilters, otherFilters } = this.splitFilters(filter);

    const foundFilter = await this.findAsync(otherFilters, (i) =>
      this.processFilter(variables, i, command, filterProcessingDetails)
    );
    if (foundFilter) {
      return true;
    }

    return !!(await this.findAsync(webhookFilters, (i) =>
      this.processFilter(variables, i, command, filterProcessingDetails)
    ));
  }

  private async compileFilter(
    value: string,
    variables: IFilterVariables,
    command: ConditionsFilterCommand
  ): Promise<string | undefined> {
    try {
      return await this.compileTemplate.execute({
        context: { organizationId: command.organizationId, source: 'runtime' },
        template: value,
        data: {
          ...variables,
        },
      });
    } catch (e: unknown) {
      if (e instanceof HandlebarsDisabledException) {
        /*
         * A literal value (e.g. an integration condition on a tenant identifier) needs no rendering, so it still
         * works with Handlebars off. A templated value is refused, and the caller records the condition as failed.
         */
        if (typeof value !== 'string' || !value.includes('{{')) return value;
        throw e;
      }

      const message = e instanceof Error ? e.message : undefined;
      const { job } = command;

      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(job as JobEntity),
          detail: DetailEnum.PROCESSING_STEP_FILTER_ERROR,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({ error: message }),
        })
      );
    }
  }

  @CachedResponse({
    builder: (command: { subscriberId: string; _environmentId: string }) =>
      buildSubscriberKey({
        _environmentId: command._environmentId,
        subscriberId: command.subscriberId,
      }),
    options: { skipSaveToCache: isMissingEntity },
  })
  public async getSubscriberBySubscriberId({
    subscriberId,
    _environmentId,
  }: {
    subscriberId: string;
    _environmentId: string;
  }) {
    return await this.subscriberRepository.findOne({
      _environmentId,
      subscriberId,
    });
  }
}

const differenceIn = (currentDate: Date, lastDate: Date, timeOperator: TimeOperatorEnum) => {
  if (timeOperator === TimeOperatorEnum.MINUTES) {
    return differenceInMinutes(currentDate, lastDate);
  }

  if (timeOperator === TimeOperatorEnum.HOURS) {
    return differenceInHours(currentDate, lastDate);
  }

  return differenceInDays(currentDate, lastDate);
};
