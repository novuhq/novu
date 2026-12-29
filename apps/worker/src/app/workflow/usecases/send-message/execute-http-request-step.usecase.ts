import { Injectable } from '@nestjs/common';
import {
  buildInvalidJsonBodyDetail,
  buildNonObjectResponseLog,
  buildNovuSignatureHeader,
  buildWorkflowVariables,
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  CreateStepConditionEvaluationDetail,
  DetailEnum,
  dashboardSanitizeControlValues,
  evaluateRules,
  extractRuleVariables,
  GetDecryptedSecretKey,
  GetDecryptedSecretKeyCommand,
  getSchemaValidator,
  HttpClientService,
  InstrumentUsecase,
  PinoLogger,
  resolveHttpRequestBody,
  shouldIncludeBody,
  toHeadersRecord,
} from '@novu/application-generic';
import {
  ControlValuesRepository,
  JobRepository,
  MessageRepository,
  NotificationTemplateEntity,
  NotificationTemplateRepository,
} from '@novu/dal';
import { compileJsonControlValues, createLiquidEngine, repairJsonString } from '@novu/framework/internal';
import {
  ControlValuesLevelEnum,
  createSensitiveFieldMatcher,
  DeliveryLifecycleDetail,
  DeliveryLifecycleStatusEnum,
  EnvironmentSystemVariables,
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  filterQueryAndRouteParams,
  filterSensitiveFields,
  isOutboundSsrfProtectionEnabled,
  ResourceOriginEnum,
} from '@novu/shared';
import { assertSafeOutboundUrl, SsrfBlockedError } from '@novu/shared/utils/ssrf-url-validation';
import { AdditionalOperation, RulesLogic } from 'json-logic-js';

import { ExecuteBridgeJob } from '../execute-bridge-job';
import { SendMessageChannelCommand } from './send-message-channel.command';
import { SendMessageResult, SendMessageStatus, SendMessageType } from './send-message-type.usecase';

const MAX_RAW_SIZE = 10_240;

@Injectable()
export class ExecuteHttpRequestStep extends SendMessageType {
  private readonly liquidEngine: ReturnType<typeof createLiquidEngine>;

  constructor(
    private jobRepository: JobRepository,
    private httpClientService: HttpClientService,
    private controlValuesRepository: ControlValuesRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private logger: PinoLogger,
    private getDecryptedSecretKey: GetDecryptedSecretKey,
    private executeBridgeJob: ExecuteBridgeJob,
    private createStepConditionEvaluationDetail: CreateStepConditionEvaluationDetail,
    protected messageRepository: MessageRepository,
    protected createExecutionDetails: CreateExecutionDetails
  ) {
    super(messageRepository, createExecutionDetails);
    this.liquidEngine = createLiquidEngine();
  }

  @InstrumentUsecase()
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: pre-existing sequential guard pipeline; each stage reports its own execution detail before returning
  public async execute(command: SendMessageChannelCommand): Promise<SendMessageResult> {
    const workflow = await this.resolveWorkflow(command);
    const controlValues = await this.fetchControlValues(command, workflow);
    const compileContext = await this.buildCompileContext(command, workflow);
    const skipRules = getSkipRules(controlValues);
    const shouldSkip = skipRules ? this.evaluateSkipCondition(skipRules, compileContext) : false;

    const wasConditionEvaluationTraced = skipRules
      ? await this.createStepConditionEvaluationDetail.execute({
          job: command.job,
          conditions: skipRules,
          evaluatedValues: extractRuleVariables(skipRules, compileContext),
          passed: !shouldSkip,
        })
      : false;

    if (shouldSkip) {
      if (!wasConditionEvaluationTraced) {
        await this.createExecutionDetails.execute(
          CreateExecutionDetailsCommand.create({
            ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
            detail: DetailEnum.SKIPPED_BRIDGE_EXECUTION,
            source: ExecutionDetailsSourceEnum.INTERNAL,
            status: ExecutionDetailsStatusEnum.FAILED,
            isTest: false,
            isRetry: false,
            raw: JSON.stringify({ skip: true }),
          })
        );
      }

      return {
        status: SendMessageStatus.SKIPPED,
        deliveryLifecycleState: {
          status: DeliveryLifecycleStatusEnum.SKIPPED,
          detail: DeliveryLifecycleDetail.USER_STEP_CONDITION,
        },
      };
    }

    const { skip: _skip, ...controlValuesWithoutSkip } = controlValues;

    const secretKeys = await this.getDecryptedSecretKey.executeAll(
      GetDecryptedSecretKeyCommand.create({ environmentId: command.environmentId })
    );

    let compiled: typeof controlValuesWithoutSkip;
    try {
      compiled = (await this.compileControlValues(
        controlValuesWithoutSkip,
        compileContext
      )) as typeof controlValuesWithoutSkip;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);

      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({
            error: `HTTP request step template compilation failed: ${errorMessage}`,
          }),
        })
      );

      return {
        status: SendMessageStatus.FAILED,
        errorMessage: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
        shouldHalt: !controlValuesWithoutSkip.continueOnFailure,
      };
    }

    const url = compiled.url as string | undefined;
    const method = (compiled.method as string) ?? 'POST';
    const rawHeaders = (compiled.headers as Array<{ key: string; value: string }> | undefined) ?? [];
    const compiledBody = compiled.body as string | Array<{ key: string; value: string }> | undefined;
    const timeout = (compiled.timeout as number | undefined) ?? 5000;

    if (!url) {
      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({
            error: 'HTTP request step is missing a URL. Please configure a URL in the step settings.',
          }),
        })
      );

      return {
        status: SendMessageStatus.FAILED,
        errorMessage: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
        shouldHalt: !controlValuesWithoutSkip.continueOnFailure,
      };
    }

    try {
      assertSafeOutboundUrl(url);
    } catch (error) {
      const errorMessage = error instanceof SsrfBlockedError ? error.message : String(error);

      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({ error: errorMessage }),
        })
      );

      return {
        status: SendMessageStatus.FAILED,
        errorMessage: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
        shouldHalt: !controlValuesWithoutSkip.continueOnFailure,
      };
    }

    const headersRecord = toHeadersRecord(rawHeaders);

    let bodyObject: Record<string, unknown> | unknown[] | undefined;
    try {
      // `repairJsonString` throws on bodies it cannot repair, so it has to stay inside this
      // try/catch to surface the failure as an execution detail instead of an unhandled job error.
      const rawBody =
        typeof compiledBody === 'string' && compiledBody.trim() ? repairJsonString(compiledBody) : compiledBody;
      bodyObject = resolveHttpRequestBody(rawBody);
    } catch (parseError) {
      const { bodyExcerpt, ...invalidBodyDetail } = buildInvalidJsonBodyDetail(
        parseError,
        compiledBody,
        collectSecretEnvValues(command.compileContext?.env)
      );

      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
          // The excerpt is cut from the rendered body, which can hold the run's sensitive values: invalid JSON can't be
          // filtered, so a run with sensitive fields keeps only the error and hint.
          raw: JSON.stringify(
            command.job.sensitiveFields?.length ? invalidBodyDetail : { ...invalidBodyDetail, bodyExcerpt }
          ),
        })
      );

      return {
        status: SendMessageStatus.FAILED,
        errorMessage: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
        shouldHalt: !controlValuesWithoutSkip.continueOnFailure,
      };
    }

    const hasBody = shouldIncludeBody(bodyObject, method);
    // HMAC is attached only after the URL has passed the synchronous SSRF
    // check. The connect-time DNS guard and redirect re-validation happen
    // inside HttpClientService when enforceSsrfProtection is enabled.
    const signatureHeaders = {
      'novu-signature': buildNovuSignatureHeader(secretKeys, hasBody ? bodyObject : {}),
    };
    const mergedHeaders = { ...headersRecord, ...signatureHeaders };

    let result: { statusCode?: number; body: unknown; headers: Record<string, string> };

    try {
      const response = await this.httpClientService.request<string>({
        url,
        method: method as 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
        headers: mergedHeaders,
        timeout,
        responseType: 'text',
        enforceSsrfProtection: isOutboundSsrfProtectionEnabled(),
        ...(hasBody ? { body: bodyObject } : {}),
      });

      const parsedBody = tryParseJson(response.body);
      const isObjectBody = parsedBody !== null && typeof parsedBody === 'object' && !Array.isArray(parsedBody);

      if (!isObjectBody) {
        await this.createExecutionDetails.execute(
          CreateExecutionDetailsCommand.create({
            ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
            detail: DetailEnum.ACTION_STEP_NON_OBJECT_RESPONSE,
            source: ExecutionDetailsSourceEnum.INTERNAL,
            status: ExecutionDetailsStatusEnum.WARNING,
            isTest: false,
            isRetry: false,
            raw: JSON.stringify(
              buildNonObjectResponseLog(
                filterUrlQuery(url, command.job.sensitiveFields),
                Array.isArray(parsedBody) ? 'array' : typeof parsedBody
              )
            ),
          })
        );
      }

      result = { statusCode: response.statusCode, body: parsedBody, headers: response.headers };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);

      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({ error: errorMessage }),
        })
      );

      return {
        status: SendMessageStatus.FAILED,
        errorMessage: DetailEnum.ACTION_STEP_EXECUTION_FAILED,
        shouldHalt: !controlValuesWithoutSkip.continueOnFailure,
      };
    }

    if (controlValuesWithoutSkip.enforceSchemaValidation && controlValuesWithoutSkip.responseBodySchema) {
      const validationResult = this.validateResponseSchema(
        result.body,
        controlValuesWithoutSkip.responseBodySchema as Record<string, unknown>
      );

      if (!validationResult.isValid) {
        const { errors } = validationResult;
        await this.createExecutionDetails.execute(
          CreateExecutionDetailsCommand.create({
            ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
            detail: DetailEnum.RESPONSE_SCHEMA_VALIDATION_FAILED,
            source: ExecutionDetailsSourceEnum.INTERNAL,
            status: ExecutionDetailsStatusEnum.FAILED,
            isTest: false,
            isRetry: false,
            raw: truncateRaw({ errors, responseBody: result.body }, command.job.sensitiveFields),
          })
        );

        return {
          status: SendMessageStatus.FAILED,
          errorMessage: DetailEnum.RESPONSE_SCHEMA_VALIDATION_FAILED,
          shouldHalt: !controlValuesWithoutSkip.continueOnFailure,
        };
      }
    }

    await this.jobRepository.updateOne(
      { _id: command.job._id, _environmentId: command.environmentId },
      { $set: { stepOutput: result.body } }
    );

    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
        detail: DetailEnum.STEP_PROCESSED,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.SUCCESS,
        isTest: false,
        isRetry: false,
        raw: truncateRaw(result, command.job.sensitiveFields),
      })
    );

    return { status: SendMessageStatus.SUCCESS };
  }

  private validateResponseSchema(
    responseBody: unknown,
    schema: Record<string, unknown>
  ): { isValid: true; errors?: undefined } | { isValid: false; errors: { path: string; message: string }[] } {
    try {
      const validate = getSchemaValidator(schema);
      const valid = validate(responseBody);

      if (valid) {
        return { isValid: true };
      }

      return {
        isValid: false,
        errors: (validate.errors ?? []).map((err) => ({
          path: err.instancePath,
          message: err.message ?? 'Validation error',
        })),
      };
    } catch (error) {
      return {
        isValid: false,
        errors: [{ path: '', message: error instanceof Error ? error.message : 'Schema compilation error' }],
      };
    }
  }

  private async compileControlValues(
    values: Record<string, unknown>,
    context: Record<string, unknown>
  ): Promise<unknown> {
    return compileJsonControlValues(values, context, this.liquidEngine);
  }

  private async buildCompileContext(
    command: SendMessageChannelCommand,
    workflow: NotificationTemplateEntity | null | undefined
  ): Promise<Record<string, unknown>> {
    const { compileContext } = command;
    const steps = await this.executeBridgeJob.buildStepsMap(command.job, command.environmentId);

    return {
      subscriber: compileContext.subscriber ?? {},
      payload: compileContext.payload ?? {},
      actor: compileContext.actor ?? {},
      tenant: compileContext.tenant ?? {},
      context: compileContext.context ?? {},
      step: compileContext.step,
      steps,
      webhook: compileContext.webhook ?? {},
      env: compileContext.env ?? {},
      workflow: workflow ? buildWorkflowVariables(workflow) : {},
    };
  }

  private evaluateSkipCondition(
    skipRules: RulesLogic<AdditionalOperation>,
    compileContext: Record<string, unknown>
  ): boolean {
    const { result, error } = evaluateRules(skipRules, compileContext);

    if (error) {
      this.logger.error({ err: error }, 'Failed to evaluate skip rule for HTTP request step');
    }

    return !result;
  }

  private async resolveWorkflow(
    command: SendMessageChannelCommand
  ): Promise<NotificationTemplateEntity | null | undefined> {
    if (command.workflow) {
      return command.workflow;
    }

    if (!command._templateId) {
      return null;
    }

    return this.notificationTemplateRepository.findById(command._templateId, command.environmentId);
  }

  private async fetchControlValues(
    command: SendMessageChannelCommand,
    workflow: NotificationTemplateEntity | null | undefined
  ): Promise<Record<string, unknown>> {
    if (!workflow) {
      return {};
    }

    const controlsEntity = await this.controlValuesRepository.findOne({
      _organizationId: command.organizationId,
      _workflowId: workflow._id,
      _stepId: command.step._id,
      level: ControlValuesLevelEnum.STEP_CONTROLS,
    });

    const rawControls = controlsEntity?.controls;

    if (!rawControls) {
      return {};
    }

    if (workflow.origin === ResourceOriginEnum.NOVU_CLOUD) {
      return dashboardSanitizeControlValues(this.logger, rawControls, command.step?.template?.type) ?? {};
    }

    return rawControls;
  }
}

/**
 * Compile-safe: adding a field to EnvironmentSystemVariables will cause a TS error here.
 */
const SYSTEM_ENV_KEYS: Record<keyof EnvironmentSystemVariables, true> = { name: true, type: true };

/**
 * `env` merges decrypted environment variables, which can hold API keys and tokens, with the
 * environment's system variables. Only the user-defined values are treated as secrets: the system
 * values are not sensitive, and masking strings as common as `prod` would gut the excerpt.
 */
function collectSecretEnvValues(env: unknown): string[] {
  if (!env || typeof env !== 'object') {
    return [];
  }

  return Object.entries(env as Record<string, unknown>)
    .filter(([key, value]) => !(key in SYSTEM_ENV_KEYS) && typeof value === 'string' && value.length > 0)
    .map(([, value]) => value as string);
}

function getSkipRules(controlValues: Record<string, unknown>): RulesLogic<AdditionalOperation> | undefined {
  const skipRules = controlValues.skip as RulesLogic<AdditionalOperation> | undefined;

  if (!skipRules || (typeof skipRules === 'object' && Object.keys(skipRules).length === 0)) {
    return undefined;
  }

  return skipRules;
}

/** A parsed JSON document, or the raw text when the response body is not JSON. */
type HttpResponseBody = string | number | boolean | null | HttpResponseBody[] | { [key: string]: HttpResponseBody };

function tryParseJson(text: string): HttpResponseBody {
  try {
    return JSON.parse(text) as HttpResponseBody;
  } catch {
    return text;
  }
}

/** The URL for a log, with `[filtered]` as the value of each query parameter whose name the run's words match. */
function filterUrlQuery(url: string, sensitiveFields: string[] | undefined): string {
  return sensitiveFields?.length
    ? filterQueryAndRouteParams(url, '', undefined, createSensitiveFieldMatcher(sensitiveFields)).url
    : url;
}

/**
 * The object serialized for an execution detail's `raw`, cut at `maxSize`. The run's sensitive values are filtered
 * first: a cut leaves invalid JSON, which the filter at write can't parse.
 */
function truncateRaw(obj: unknown, sensitiveFields: string[] | undefined, maxSize: number = MAX_RAW_SIZE): string {
  const filtered = sensitiveFields?.length
    ? filterSensitiveFields(obj, createSensitiveFieldMatcher(sensitiveFields))
    : obj;
  const serialized = JSON.stringify(filtered);
  if (serialized.length <= maxSize) {
    return serialized;
  }

  const suffix = '... [truncated]';

  return serialized.slice(0, maxSize - suffix.length) + suffix;
}
