import { randomBytes } from 'node:crypto';
import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { EventType, RequestTraceInput } from '@novu/application-generic';
import {
  ExecuteBridgeRequest,
  ExecuteBridgeRequestCommand,
  ExecuteBridgeRequestDto,
  FeatureFlagsService,
  getPayloadSchemaValidator,
  Instrument,
  InstrumentUsecase,
  IWorkflowDataDto,
  isClickHouseConfigured,
  LogRepository,
  mapEventTypeToTitle,
  PinoLogger,
  SensitiveFieldsReader,
  StorageHelperService,
  TraceLogRepository,
  WorkflowQueueService,
} from '@novu/application-generic';
import {
  AgentRepository,
  NotificationTemplateRepository,
  TenantEntity,
  TenantRepository,
  UserEntity,
  WorkflowOverrideEntity,
  WorkflowOverrideRepository,
} from '@novu/dal';
import { DiscoverWorkflowOutput, GetActionEnum } from '@novu/framework/internal';
import {
  FeatureFlagsKeysEnum,
  filterWithSensitiveFields,
  ResourceOriginEnum,
  TriggerEventStatusEnum,
  TriggerRecipientsPayload,
} from '@novu/shared';
import { assertSafeOutboundUrl, SsrfBlockedError } from '@novu/shared/utils/ssrf-url-validation';
import { env } from '../../../../config/env';
import { generateTransactionId } from '../../../shared/helpers/generate-transaction-id';
import { PayloadValidationException } from '../../exceptions/payload-validation-exception';
import { RecipientSchema } from '../../utils/trigger-recipient-validation';
import {
  ParseEventRequestBroadcastCommand,
  ParseEventRequestCommand,
  ParseEventRequestMulticastCommand,
  TriggerWorkflow,
} from './parse-event-request.command';

export type ParseEventRequestResult = {
  acknowledged: boolean;
  status: TriggerEventStatusEnum;
  transactionId: string;
  activityFeedLink?: string;
  jobData?: IWorkflowDataDto;
};

@Injectable()
export class ParseEventRequest {
  constructor(
    private notificationTemplateRepository: NotificationTemplateRepository,
    private storageHelperService: StorageHelperService,
    private workflowQueueService: WorkflowQueueService,
    private tenantRepository: TenantRepository,
    private workflowOverrideRepository: WorkflowOverrideRepository,
    private executeBridgeRequest: ExecuteBridgeRequest,
    private logger: PinoLogger,
    private featureFlagService: FeatureFlagsService,
    private traceLogRepository: TraceLogRepository,
    protected moduleRef: ModuleRef,
    private agentRepository: AgentRepository,
    private sensitiveFieldsReader: SensitiveFieldsReader
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: sequential trigger guards (bridge, workflow lookup, payload schema, tenant, active, steps) before dispatch
  public async execute(command: ParseEventRequestCommand): Promise<ParseEventRequestResult> {
    const transactionId = command.transactionId || generateTransactionId();
    const requestId = command.requestId;

    try {
      if (command.agentId !== undefined) {
        if (command.agentId === null) {
          command._agentId = null;
        } else {
          command._agentId = await this.validateTriggerAgent(command);
        }
      }

      const statelessWorkflowAllowed = this.isStatelessWorkflowAllowed(command.bridgeUrl);

      if (statelessWorkflowAllowed) {
        const discoveredWorkflow = await this.queryDiscoverWorkflow(command);

        if (!discoveredWorkflow) {
          await this.createRequestTrace({
            requestId,
            command,
            eventType: 'request_workflow_not_found',
            transactionId,
            status: 'error',
            message: 'Bridge workflow not found',
          });
          throw new UnprocessableEntityException('workflow_not_found');
        }

        return await this.dispatchEventToWorkflowQueue({
          requestId,
          command,
          transactionId,
          discoveredWorkflow,
        });
      }

      const template =
        command.workflow ||
        (await this.getNotificationTemplateByTriggerIdentifier({
          environmentId: command.environmentId,
          triggerIdentifier: command.identifier,
        }));

      if (!template) {
        await this.createRequestTrace({
          requestId,
          command,
          eventType: 'request_workflow_not_found',
          transactionId,
          status: 'error',
          message: 'Notification template not found',
        });
        throw new UnprocessableEntityException('workflow_not_found');
      }

      if (template.validatePayload && template.payloadSchema) {
        try {
          const validatedPayload = this.validateAndApplyPayloadDefaults(command.payload, template.payloadSchema);
          // eslint-disable-next-line no-param-reassign
          command.payload = validatedPayload;
        } catch (error) {
          if (error instanceof PayloadValidationException) {
            await this.createRequestTrace({
              requestId,
              command,
              eventType: 'request_payload_validation_failed',
              transactionId,
              status: 'error',
              message: 'Payload validation failed',
              rawData: { validationErrors: error.message, payload: command.payload },
            });
          }
          throw error;
        }
      }

      let tenant: Pick<TenantEntity, '_id'> | null = null;
      if (command.tenant) {
        tenant = await this.tenantRepository.findOne(
          {
            _environmentId: command.environmentId,
            identifier: typeof command.tenant === 'string' ? command.tenant : command.tenant.identifier,
          },
          '_id',
          { readPreference: 'secondaryPreferred' }
        );

        if (!tenant) {
          return {
            acknowledged: true,
            status: TriggerEventStatusEnum.TENANT_MISSING,
            transactionId,
          };
        }
      }

      let workflowOverride: Pick<WorkflowOverrideEntity, '_id' | 'active'> | null = null;
      if (tenant) {
        workflowOverride = await this.workflowOverrideRepository.findOne(
          {
            _environmentId: command.environmentId,
            _workflowId: template._id,
            _tenantId: tenant._id,
          },
          '_id active'
        );
      }

      const inactiveWorkflow = !workflowOverride && !template.active;
      const inactiveWorkflowOverride = workflowOverride && !workflowOverride.active;

      if (inactiveWorkflowOverride || inactiveWorkflow) {
        return {
          acknowledged: true,
          status: TriggerEventStatusEnum.NOT_ACTIVE,
          transactionId,
        };
      }

      if (!template.steps?.length) {
        return {
          acknowledged: true,
          status: TriggerEventStatusEnum.NO_WORKFLOW_STEPS,
          transactionId,
        };
      }

      // Modify Attachment Key Name, Upload attachments to Storage Provider and Remove file from payload
      if (command.payload && Array.isArray(command.payload.attachments)) {
        this.modifyAttachments(command);
        await this.storageHelperService.uploadAttachments(command.payload.attachments);
        // eslint-disable-next-line no-param-reassign
        command.payload.attachments = command.payload.attachments.map(({ file, ...attachment }) => attachment);
      }

      const result = await this.dispatchEventToWorkflowQueue({
        requestId,
        command,
        transactionId,
      });

      return result;
    } catch (error) {
      await this.createRequestTrace({
        requestId,
        command,
        eventType: 'request_failed',
        transactionId,
        status: 'error',
        message: `Request processing failed: ${error.message}`,
        rawData: { error: error.message, stack: error.stack },
      });

      throw error;
    }
  }

  @Instrument()
  private async createRequestTrace({
    requestId,
    command,
    eventType,
    transactionId,
    status = 'success',
    message,
    rawData,
  }: {
    requestId: string | undefined;
    command: ParseEventRequestCommand;
    eventType: EventType;
    transactionId: string;
    status?: 'success' | 'error';
    message?: string;
    rawData?: unknown;
  }): Promise<void> {
    if (!requestId) {
      this.logger.warn(
        {
          identifier: command.identifier,
          eventType,
          transactionId,
          status,
          message,
          organizationId: command.organizationId,
          environmentId: command.environmentId,
        },
        'Request trace skipped, no request ID found'
      );

      return;
    }

    try {
      const traceData: RequestTraceInput = {
        created_at: LogRepository.formatDateTime64(new Date()),
        organization_id: command.organizationId,
        environment_id: command.environmentId,
        user_id: command.userId,
        subscriber_id: '',
        external_subscriber_id: '',
        event_type: eventType,
        title: mapEventTypeToTitle(eventType),
        message: message || '',
        raw_data: await this.serializeRawData(command, rawData),
        status,
        entity_id: requestId,
        workflow_run_identifier: command.identifier,
        workflow_id: command.workflow?._id || '',
        provider_id: '',
      };

      await this.traceLogRepository.createRequest([traceData]);
    } catch (error) {
      this.logger.error(
        {
          error,
          eventType,
          transactionId,
          organizationId: command.organizationId,
          environmentId: command.environmentId,
        },
        'Failed to create request trace'
      );
    }
  }

  /**
   * A trace's raw data as stored, with the organization's sensitive fields filtered like the request's log. Read only
   * for the traces that carry data, which report a failure or invalid recipients, in line before the trace is written;
   * a failed read rejects, so no trace is stored unfiltered.
   */
  private async serializeRawData(command: ParseEventRequestCommand, rawData: unknown): Promise<string> {
    if (!rawData) {
      return '';
    }

    const words = await this.sensitiveFieldsReader.getWords({
      organizationId: command.organizationId,
      environmentId: command.environmentId,
    });

    return JSON.stringify(filterWithSensitiveFields(rawData, words));
  }

  @Instrument()
  private async queryDiscoverWorkflow(command: ParseEventRequestCommand): Promise<DiscoverWorkflowOutput | null> {
    if (!command.bridgeUrl) {
      return null;
    }

    this.assertSafeBridgeUrl(command.bridgeUrl);

    const discover = (await this.executeBridgeRequest.execute(
      ExecuteBridgeRequestCommand.create({
        statelessBridgeUrl: command.bridgeUrl,
        environmentId: command.environmentId,
        action: GetActionEnum.DISCOVER,
        workflowOrigin: ResourceOriginEnum.EXTERNAL,
        // User-supplied stateless bridgeUrl: always pin the connection to a
        // validated public IP and re-validate every redirect. Self-hosted
        // internal bridges must be allow-listed via NOVU_SAFE_OUTBOUND_ALLOW.
        // The downstream EXECUTE call from the worker enforces the same guard
        // — see `apps/worker/src/app/workflow/usecases/execute-bridge-job`.
        enforceSsrfProtection: true,
      })
    )) as ExecuteBridgeRequestDto<GetActionEnum.DISCOVER>;

    return discover.workflows.find((findWorkflow) => findWorkflow.workflowId === command.identifier) || null;
  }

  // The trigger pipeline performs an outbound DISCOVER request against the
  // caller-supplied `bridgeUrl` (stateless workflow flow used by the local
  // Studio / CLI), and then persists that URL onto the queued workflow job
  // so the worker re-uses it for every step's EXECUTE call. Without an SSRF
  // guard, a caller with EVENT_WRITE can repoint the bridge at internal
  // hosts (loopback, RFC1918, link-local 169.254.169.254, cloud metadata)
  // and have the API + worker process fan out to those targets.
  //
  // The synchronous `assertSafeOutboundUrl` check rejects non-http schemes,
  // embedded credentials, blocked hostnames, and private/link-local IP
  // literals (unless allow-listed via NOVU_SAFE_OUTBOUND_ALLOW). The
  // connect-time DNS-pinned guard against hostname→private resolution is
  // applied via `enforceSsrfProtection: true` on the actual outbound request.
  private assertSafeBridgeUrl(bridgeUrl: string): void {
    try {
      assertSafeOutboundUrl(bridgeUrl);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw new BadRequestException(`bridgeUrl: ${err.message}`);
      }
      throw err;
    }
  }

  @Instrument()
  private async dispatchEventToWorkflowQueue({
    requestId,
    command,
    transactionId,
    discoveredWorkflow,
  }: {
    requestId: string;
    command: ParseEventRequestMulticastCommand | ParseEventRequestBroadcastCommand;
    transactionId: string;
    discoveredWorkflow?: DiscoverWorkflowOutput | null;
  }): Promise<ParseEventRequestResult> {
    // biome-ignore lint/correctness/noUnusedVariables: eliminate from queue
    const { workflow, agentId, ...commandArgs } = command;

    const isDryRun = await this.featureFlagService.getFlag({
      environment: { _id: command.environmentId },
      organization: { _id: command.organizationId },
      user: { _id: command.userId } as UserEntity,
      key: FeatureFlagsKeysEnum.IS_SUBSCRIBER_ID_VALIDATION_DRY_RUN_ENABLED,
      defaultValue: true,
    });

    if ('to' in commandArgs) {
      const { validRecipients, invalidRecipients } = this.parseRecipients(commandArgs.to);

      if (invalidRecipients.length > 0 && isDryRun) {
        this.logger.warn(
          {
            identifier: command.identifier,
            transactionId,
            invalidRecipientsCount: invalidRecipients.length,
            organizationId: command.organizationId,
            environmentId: command.environmentId,
          },
          '[Dry run] Invalid recipients'
        );
      }

      /**
       * If all the recipients are invalid, we should return with status INVALID_RECIPIENTS,
       * otherwise we should continue with the valid recipients.
       */
      if (!validRecipients && !isDryRun) {
        await this.createRequestTrace({
          requestId,
          command,
          eventType: 'request_invalid_recipients',
          transactionId,
          status: 'error',
          message: 'All recipients are invalid',
          rawData: { invalidRecipients },
        });

        return {
          acknowledged: true,
          status: TriggerEventStatusEnum.INVALID_RECIPIENTS,
          transactionId,
        };
      }

      if (!isDryRun && validRecipients) {
        commandArgs.to = validRecipients as TriggerRecipientsPayload;
      }
    }

    const jobData: IWorkflowDataDto = {
      ...commandArgs,
      actor: command.actor,
      transactionId,
      bridgeWorkflow: discoveredWorkflow ?? undefined,
      requestId,
    };

    if (!command.skipQueueInsertion) {
      await this.workflowQueueService.add({ name: transactionId, data: jobData, groupId: command.organizationId });
      this.logger.debug(
        {
          identifier: command.identifier,
          transactionId,
          discoveredWorkflowId: discoveredWorkflow?.workflowId,
          organizationId: command.organizationId,
          environmentId: command.environmentId,
        },
        'Event dispatched to [Workflow] Queue'
      );
    }

    const dashboardBaseUrl = env.DASHBOARD_URL || env.FRONT_BASE_URL;
    let activityFeedLink: string | undefined;
    if (isClickHouseConfigured() && dashboardBaseUrl) {
      const isHttpLogsPageEnabled = await this.featureFlagService.getFlag({
        environment: { _id: command.environmentId },
        organization: { _id: command.organizationId },
        user: { _id: command.userId } as UserEntity,
        key: FeatureFlagsKeysEnum.IS_HTTP_LOGS_PAGE_ENABLED,
        defaultValue: false,
      });

      if (isHttpLogsPageEnabled) {
        activityFeedLink = `${dashboardBaseUrl}/env/${command.environmentId}/activity/requests?selectedLogId=${requestId}`;
      }
    }

    return {
      acknowledged: true,
      status: TriggerEventStatusEnum.PROCESSED,
      transactionId,
      ...(activityFeedLink ? { activityFeedLink } : {}),
      jobData: command.skipQueueInsertion ? jobData : undefined,
    };
  }

  private async validateTriggerAgent(command: ParseEventRequestCommand): Promise<string> {
    const agentIdentifier = command.agentId;
    if (typeof agentIdentifier !== 'string' || agentIdentifier.trim().length === 0) {
      throw new BadRequestException('Agent identifier must be a non-empty string.');
    }

    const agent = await this.agentRepository.findOne(
      {
        identifier: agentIdentifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_id']
    );

    if (!agent) {
      throw new BadRequestException(`Agent with identifier "${agentIdentifier}" was not found.`);
    }

    return agent._id;
  }

  private isStatelessWorkflowAllowed(bridgeUrl: string | undefined) {
    if (!bridgeUrl) {
      return false;
    }

    return true;
  }

  @Instrument()
  private async getNotificationTemplateByTriggerIdentifier(command: {
    triggerIdentifier: string;
    environmentId: string;
  }): Promise<TriggerWorkflow | null> {
    return await this.notificationTemplateRepository.findOne(
      {
        _environmentId: command.environmentId,
        'triggers.identifier': command.triggerIdentifier,
      },
      '_id active payloadSchema validatePayload steps._id',
      { readPreference: 'secondaryPreferred' }
    );
  }

  @Instrument()
  private modifyAttachments(command: ParseEventRequestCommand): void {
    const invalidAttachmentIndices = command.payload.attachments
      .map((attachment, index) => {
        const file = attachment?.file;

        if (file === null || file === undefined) {
          return index;
        }

        if (isAttachmentFileContent(file)) {
          return -1;
        }

        return index;
      })
      .filter((index) => index >= 0);

    if (invalidAttachmentIndices.length > 0) {
      throw new PayloadValidationException(
        invalidAttachmentIndices.map((index) => ({
          field: `attachments.${index}.file`,
          message: 'Each attachment must include file content as a base64-encoded string or Buffer',
        }))
      );
    }

    // eslint-disable-next-line no-param-reassign
    command.payload.attachments = command.payload.attachments.map((attachment) => {
      const randomId = randomBytes(16).toString('hex');

      return {
        ...attachment,
        name: attachment.name,
        file: toAttachmentFileBuffer(attachment.file),
        storagePath: `${command.organizationId}/${command.environmentId}/${randomId}/${attachment.name}`,
      };
    });
  }

  /**
   * Validates a single Parent item.
   * @param item - The item to validate
   * @param invalidValues - Array to collect invalid values
   * @returns The valid item or null if invalid
   */
  // Not instrumented: it runs once per recipient, inside the `parseRecipients` segment.
  private validateItem(item: unknown, invalidValues: unknown[]) {
    const result = RecipientSchema.safeParse(item);
    if (result.success) {
      return result.data;
    } else {
      invalidValues.push(item);

      return null;
    }
  }

  /**
   * Parses and validates the recipients from the given input.
   *
   * The input can be a single recipient or an array of recipients. Each recipient can be:
   * - A string that matches the `SUBSCRIBER_ID_REGEX`
   * - An object with a `subscriberId` property that matches the `SUBSCRIBER_ID_REGEX`
   * - An object with a `topicKey` property that matches the `SUBSCRIBER_ID_REGEX`
   *
   * If the input is valid, it returns the parsed data. If the input is an array, it returns an object
   * containing arrays of valid and invalid values. If the input is a single item, it returns an object
   * containing the valid item and an array of invalid values.
   *
   * @param input - The input to parse and validate. Can be a single recipient or an array of recipients.
   * @returns The object containing valid and invalid values.
   */
  @Instrument()
  private parseRecipients(input: unknown) {
    const invalidValues: unknown[] = [];

    /*
     * Validate array items one at a time rather than parsing the whole array with a single schema:
     * a whole-array parse collects the issues of every invalid item at once, so a large array of
     * invalid recipients can exhaust memory (GHSA-mrhx-c7xc-m3w5).
     */
    if (Array.isArray(input)) {
      const validValues = input.map((item) => this.validateItem(item, invalidValues)).filter(Boolean);

      return { validRecipients: validValues, invalidRecipients: invalidValues };
    }

    // If input is a single item
    const validItem = this.validateItem(input, invalidValues);

    return { validRecipients: validItem, invalidRecipients: invalidValues };
  }

  @Instrument()
  private validateAndApplyPayloadDefaults(payload: Record<string, unknown>, schema: object): Record<string, unknown> {
    const validate = getPayloadSchemaValidator(schema);
    const payloadWithDefaults = JSON.parse(JSON.stringify(payload));
    const valid = validate(payloadWithDefaults);

    if (!valid && validate.errors) {
      throw PayloadValidationException.fromAjvErrors(validate.errors, payload, schema);
    }

    return payloadWithDefaults;
  }
}

type SerializedBuffer = { type: 'Buffer'; data: number[] };

function isSerializedBuffer(value: unknown): value is SerializedBuffer {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<SerializedBuffer>;

  return candidate.type === 'Buffer' && Array.isArray(candidate.data);
}

function isAttachmentFileContent(file: unknown): file is string | Buffer | SerializedBuffer {
  return typeof file === 'string' || Buffer.isBuffer(file) || isSerializedBuffer(file);
}

function toAttachmentFileBuffer(file: string | Buffer | SerializedBuffer): Buffer {
  if (Buffer.isBuffer(file)) {
    return file;
  }

  if (isSerializedBuffer(file)) {
    return Buffer.from(file.data);
  }

  return Buffer.from(file, 'base64');
}
