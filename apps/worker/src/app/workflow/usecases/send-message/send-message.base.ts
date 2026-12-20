import { Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  buildWorkflowVariablesForJob,
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  createLegacyI18nInstance,
  createProviderSelectedMessage,
  DetailEnum,
  GetNovuProviderCredentials,
  Instrument,
  type IntegrationFilterData,
  type IntegrationSelectionResult,
  SelectIntegration,
  SelectIntegrationCommand,
  SelectVariant,
  SelectVariantCommand,
} from '@novu/application-generic';
import { JobEntity, MessageRepository, MessageTemplateEntity, SubscriberRepository } from '@novu/dal';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  EmailProviderIdEnum,
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  filterWithSensitiveFields,
  getProviderOverrideConfig,
  INTEGRATION_OVERRIDES_OUTPUT_KEY,
  layerClaimsExclusiveGroup,
  ProvidersIdEnum,
  providers,
  resolveExclusiveRoutingKeys,
  SmsProviderIdEnum,
  TriggerOverrides,
  unpackProviderOverrideOutput,
} from '@novu/shared';
import { cloneDeep, isPlainObject, mergeWith } from 'lodash';
import { PlatformException, TRANSLATIONS_SERVICE } from '../../../shared/utils';
import { SendMessageChannelCommand } from './send-message-channel.command';
import { SendMessageResult, SendMessageStatus, SendMessageType } from './send-message-type.usecase';

/**
 * Never replace this with a plain `merge`: lodash merges arrays element-by-element, so a
 * higher-priority `blocks: [x]` layered over a persisted `blocks: [a, b, c]` would yield
 * `[merge(a, x), b, c]` — a corrupted first element plus two stale ones. An override array is a
 * complete replacement of the list it overrides, so the higher-priority array wins whole.
 *
 * The clone keeps the result detached from the command the way `merge` used to: the merged blob
 * leaves the worker as `bridgeProviderData`, and it is reused across every endpoint of a fan-out.
 */
function replaceArrays(_targetValue: unknown, sourceValue: unknown): unknown[] | undefined {
  if (Array.isArray(sourceValue)) {
    return cloneDeep(sourceValue);
  }

  return undefined;
}

type BridgeProviderOverrides = {
  providers?: Record<string, Record<string, unknown>>;
};

/**
 * For each exclusive key group, the highest-precedence layer that claims it — sets one of its keys
 * to a value `resolveExclusiveRoutingKeys` can still use — keeps its group keys, and every other
 * layer loses them. That stops a deep-merge from leaving a mixed destination (e.g. FCM `topic` from
 * bridge + `tokens` from trigger).
 *
 * Group keys on non-claiming layers are dropped rather than merged, so an unusable value cannot
 * silently take the destination away: lodash merges `topic: ''` over a dashboard `topic: 'orders'`,
 * and the resolver would then discard the empty string and find no destination at all.
 *
 * `layers` is ordered low → high precedence. Returns shallow-cloned layers; originals are untouched.
 */
function applyExclusiveKeyGroups(
  layers: readonly Record<string, unknown>[],
  exclusiveKeyGroups: readonly (readonly string[])[]
): Record<string, unknown>[] {
  if (exclusiveKeyGroups.length === 0) {
    return [...layers];
  }

  const result = layers.map((layer) => ({ ...layer }));

  for (const group of exclusiveKeyGroups) {
    let claimed = false;

    for (let i = result.length - 1; i >= 0; i -= 1) {
      const layer = result[i];

      if (!claimed && layerClaimsExclusiveGroup(layer, group)) {
        claimed = true;
        continue;
      }

      for (const key of group) {
        delete layer[key];
      }
    }
  }

  return result;
}

function resolveExclusiveKeyGroups(providerId: string): readonly (readonly string[])[] {
  return getProviderOverrideConfig(providerId)?.exclusiveKeyGroups ?? [];
}

/**
 * Novu's demo email/SMS providers send with Novu-owned credentials (our SendGrid / Twilio accounts).
 * Tenant overrides and `_passthrough` would let a caller rewrite the provider request
 * (`personalizations`, `to`/`cc`/`bcc`, `from`, `statusCallback`, …) and bypass the shared-provider
 * recipient restriction, turning our accounts into an open relay. Never forward overrides to them.
 */
export function isNovuSharedProvider(providerId: string | undefined): boolean {
  return providerId === EmailProviderIdEnum.Novu || providerId === SmsProviderIdEnum.Novu;
}

/**
 * Resolves one provider's overrides from lowest to highest precedence: what the bridge or the
 * dashboard persisted for the provider, then for the sending integration, then the workflow-global
 * trigger override, then the step-scoped one.
 *
 * The integration overrides map rides inside the bridge provider entry and is never provider data,
 * so it is stripped from the result whichever layer carried it.
 *
 * When the provider declares exclusive key groups (e.g. FCM routing destinations), the highest layer
 * that sets a usable key in a group evicts all group keys contributed by the other layers before merge.
 */
export function combineProviderOverrides(
  bridgeData: BridgeProviderOverrides | null | undefined,
  overrides: TriggerOverrides | undefined,
  stepId: string | undefined,
  providerId: string,
  integrationIdentifier?: string
): Record<string, unknown> {
  if (isNovuSharedProvider(providerId)) {
    return {};
  }

  const [providerLayer, integrationLayer, workflowLayer, stepLayer] = resolveOverrideLayers(
    bridgeData,
    overrides,
    stepId,
    providerId,
    integrationIdentifier
  );

  const combined: Record<string, unknown> = mergeWith(
    {},
    providerLayer,
    integrationLayer,
    workflowLayer,
    stepLayer,
    replaceArrays
  );
  delete combined[INTEGRATION_OVERRIDES_OUTPUT_KEY];

  return combined;
}

const INTEGRATION_LAYER_INDEX = 1;

/**
 * True when the sending integration's own override supplies the winning exclusive key group, i.e. it
 * chose the destination rather than a provider-wide or trigger layer. Mirrors
 * `resolveExclusiveRoutingKeys`: a `_passthrough.body` claim on any layer outranks top-level keys.
 */
export function integrationOverrideClaimsExclusiveKeys(
  bridgeData: BridgeProviderOverrides | null | undefined,
  overrides: TriggerOverrides | undefined,
  stepId: string | undefined,
  providerId: string,
  integrationIdentifier: string
): boolean {
  const layers = resolveOverrideLayers(bridgeData, overrides, stepId, providerId, integrationIdentifier);
  const mergedPassthroughBody = mergeWith({}, ...layers.map(readPassthroughBody), replaceArrays);

  return resolveExclusiveKeyGroups(providerId).some((group) => {
    const [passthroughKey] = Object.keys(
      resolveExclusiveRoutingKeys({ _passthrough: { body: mergedPassthroughBody } }, [group])
    );
    const claims = passthroughKey
      ? layers.map((layer) => layerClaimsExclusiveGroup(readPassthroughBody(layer), [passthroughKey]))
      : layers.map((layer) => layerClaimsExclusiveGroup(layer, group));

    return claims.lastIndexOf(true) === INTEGRATION_LAYER_INDEX;
  });
}

function readPassthroughBody(layer: Record<string, unknown>): Record<string, unknown> {
  const body = (layer._passthrough as { body?: unknown } | undefined)?.body;

  return isPlainObject(body) ? (body as Record<string, unknown>) : {};
}

function resolveOverrideLayers(
  bridgeData: BridgeProviderOverrides | null | undefined,
  overrides: TriggerOverrides | undefined,
  stepId: string | undefined,
  providerId: string,
  integrationIdentifier?: string
): Record<string, unknown>[] {
  const { providerOverride, integrationOverrides } = unpackProviderOverrideOutput(bridgeData?.providers?.[providerId]);
  const integrationOverride = integrationIdentifier ? (integrationOverrides[integrationIdentifier] ?? {}) : {};
  const workflowGlobalProviderOverrides = overrides?.providers?.[providerId] || {};
  const stepScopedOverrides = stepId ? overrides?.steps?.[stepId]?.providers?.[providerId] || {} : {};

  return applyExclusiveKeyGroups(
    [providerOverride, integrationOverride, workflowGlobalProviderOverrides, stepScopedOverrides],
    resolveExclusiveKeyGroups(providerId)
  );
}

/**
 * Merges every trigger override shape addressed to one provider, lowest priority first:
 *   1. Deprecated channel bucket:    `overrides.<channel>`
 *   2. Deprecated flat provider key: `overrides.<providerId>`
 *   3. Workflow-wide provider:       `overrides.providers.<providerId>`
 *   4. Step-scoped provider:         `overrides.steps.<stepId>.providers.<providerId>`
 *
 * Use it for fields the worker reads itself (e.g. SMS `to`/`from`, email `cc`) — provider request
 * bodies get the nested shapes through `combineProviderOverrides` instead.
 */
export function mergeTriggerProviderOverrides(
  overrides: TriggerOverrides | undefined,
  channel: string | undefined,
  providerId: string | undefined,
  stepId: string | undefined
): Record<string, unknown> {
  if (isNovuSharedProvider(providerId)) {
    return {};
  }

  const legacyOverrides = overrides as Record<string, Record<string, unknown> | undefined> | undefined;

  return {
    ...(channel ? legacyOverrides?.[channel] || {} : {}),
    ...(providerId ? legacyOverrides?.[providerId] || {} : {}),
    ...(providerId ? overrides?.providers?.[providerId] || {} : {}),
    ...(providerId && stepId ? overrides?.steps?.[stepId]?.providers?.[providerId] || {} : {}),
  };
}

/**
 * Returns the first candidate that is a non-blank string. Used by phone-addressed channels (SMS and
 * phone-based chat providers such as WhatsApp) to pick the recipient: an override `to` first, then
 * the payload or subscriber phone.
 */
export function resolvePhoneDestination(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (isNonBlankString(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

/**
 * Provider SDKs merge provider data over the resolved recipient. A blank `to` would replace the
 * phone that `resolvePhoneDestination` already chose, so drop it (top level and `_passthrough.body`).
 */
export function omitBlankPhoneDestination(providerData: Record<string, unknown>): Record<string, unknown> {
  const withoutTopLevelTo = isBlankString(providerData.to) ? withoutKey(providerData, 'to') : providerData;
  const passthrough = withoutTopLevelTo._passthrough;

  if (!isRecord(passthrough)) {
    return withoutTopLevelTo;
  }

  const body = passthrough.body;

  if (!isRecord(body) || !isBlankString(body.to)) {
    return withoutTopLevelTo;
  }

  return {
    ...withoutTopLevelTo,
    _passthrough: {
      ...passthrough,
      body: withoutKey(body, 'to'),
    },
  };
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isBlankString(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function withoutKey(record: Record<string, unknown>, key: string): Record<string, unknown> {
  const { [key]: _removed, ...rest } = record;

  return rest;
}

export abstract class SendMessageBase extends SendMessageType {
  abstract readonly channelType: ChannelTypeEnum;
  protected constructor(
    protected messageRepository: MessageRepository,
    protected createExecutionDetails: CreateExecutionDetails,
    protected subscriberRepository: SubscriberRepository,
    protected selectIntegration: SelectIntegration,
    protected getNovuProviderCredentials: GetNovuProviderCredentials,
    protected selectVariant: SelectVariant,
    protected moduleRef: ModuleRef
  ) {
    super(messageRepository, createExecutionDetails);
  }

  @Instrument()
  protected async getIntegration(params: {
    id?: string;
    providerId?: ProvidersIdEnum;
    identifier?: string;
    organizationId: string;
    environmentId: string;
    channelType: ChannelTypeEnum;
    userId: string;
    recipientEmail?: string;
    filterData: IntegrationFilterData;
  }): Promise<IntegrationSelectionResult | undefined> {
    const selection = await this.selectIntegration.execute(SelectIntegrationCommand.create(params));

    if (!selection) {
      return;
    }

    const { integration } = selection;

    if (
      integration.providerId === EmailProviderIdEnum.Novu ||
      integration.providerId === SmsProviderIdEnum.Novu ||
      integration.providerId === ChatProviderIdEnum.Novu
    ) {
      integration.credentials = await this.getNovuProviderCredentials.execute({
        channelType: this.channelType,
        providerId: integration.providerId,
        environmentId: integration._environmentId,
        organizationId: integration._organizationId,
        userId: params.userId,
        recipientEmail: params.recipientEmail,
      });
    }

    return selection;
  }

  protected getIntegrationFilterData(command: SendMessageChannelCommand) {
    return {
      tenant: command.job.tenant,
      payload: command.compileContext?.payload,
      subscriber: command.compileContext?.subscriber,
      context: command.compileContext?.context,
      workflow: buildWorkflowVariablesForJob({
        workflow: command.workflow,
        workflowMetadata: command.job.step.workflowMetadata,
        identifier: command.identifier,
        tags: command.tags,
        severity: command.severity,
      }),
    };
  }

  protected storeContent(): boolean {
    return this.channelType === ChannelTypeEnum.IN_APP || process.env.STORE_NOTIFICATION_CONTENT === 'true';
  }

  /**
   * Payload-dedup write policy for a stored message: when enabled, the payload
   * is not persisted on the message and is resolved from the parent
   * notification at read time. When off, the channel's payload is persisted as
   * before, filtered (see `filterSensitiveFieldsToPersist`). In-app messages keep
   * their own payload and don't use this.
   */
  protected payloadToPersist<T>(command: SendMessageChannelCommand, payload: T): T | undefined {
    return command.isPayloadDedupEnabled ? undefined : this.filterSensitiveFieldsToPersist(command, payload);
  }

  /**
   * The copy of a value a message stores, with the run's sensitive fields set to `[filtered]`: nothing reads a sent
   * message's payload or overrides for delivery. The value itself is never changed, so the send uses the real one.
   * Runs without sensitive fields store it as it is.
   */
  protected filterSensitiveFieldsToPersist<T>(command: SendMessageChannelCommand, value: T): T {
    return filterWithSensitiveFields(value, command.job.sensitiveFields);
  }

  protected getCompilePayload(compileContext) {
    const { payload, ...rest } = compileContext;

    return { ...payload, ...rest };
  }

  protected async sendErrorHandlebars(job: JobEntity, error: string): Promise<SendMessageResult> {
    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(job),
        detail: DetailEnum.MESSAGE_CONTENT_NOT_GENERATED,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.FAILED,
        isTest: false,
        isRetry: false,
        raw: JSON.stringify({ error }),
      })
    );

    return {
      status: SendMessageStatus.FAILED,
      errorMessage: DetailEnum.MESSAGE_CONTENT_NOT_GENERATED,
    };
  }

  /**
   * Call once for each integration a step sends through, before sending. The job carries a provider
   * snapshot taken when the run was created (the channel's primary or first active integration);
   * conditions, overrides and fan-out can send through another. Traces are built from the job, so
   * stamping it here makes message_sent, which usage counts per provider, name the one that sent.
   */
  @Instrument()
  protected async recordSelectedIntegration(job: JobEntity, selection: IntegrationSelectionResult) {
    const { integration, matchedConditions } = selection;
    job.providerId = integration.providerId;

    const providerDisplayName = providers.find((el) => el.id === integration.providerId)?.displayName || 'Unknown';
    const details = [
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(job),
        detail: createProviderSelectedMessage(providerDisplayName) as DetailEnum,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.PENDING,
        isTest: false,
        isRetry: false,
        raw: JSON.stringify({
          providerId: integration.providerId,
          identifier: integration.identifier,
          name: integration.name,
          _environmentId: integration._environmentId,
          _id: integration._id,
        }),
      }),
    ];

    if (matchedConditions) {
      details.unshift(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(job),
          detail: DetailEnum.INTEGRATION_CONDITIONS_MATCHED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.SUCCESS,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({
            integrationIdentifier: integration.identifier,
            matchedConditions,
          }),
        })
      );
    }

    await Promise.all(details.map((detail) => this.createExecutionDetailBestEffort(detail)));
  }

  private async createExecutionDetailBestEffort(command: CreateExecutionDetailsCommand): Promise<void> {
    try {
      await this.createExecutionDetails.execute(command);
    } catch (error) {
      Logger.error(error, `Failed to create "${command.detail}" execution detail`, SendMessageBase.name);
    }
  }

  @Instrument()
  protected async processVariants(command: SendMessageChannelCommand): Promise<MessageTemplateEntity> {
    const { messageTemplate, conditions } = await this.selectVariant.execute(
      SelectVariantCommand.create({
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        userId: command.userId,
        step: command.step,
        job: command.job,
        filterData: command.compileContext ?? {},
      })
    );

    if (conditions) {
      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.VARIANT_CHOSEN,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.PENDING,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({ conditions }),
        })
      );
    }

    return messageTemplate;
  }

  @Instrument()
  protected async initiateTranslations(environmentId: string, organizationId: string, locale: string | undefined) {
    try {
      if (process.env.NOVU_ENTERPRISE === 'true' || process.env.CI_EE_TEST === 'true') {
        if (!this.moduleRef.get(TRANSLATIONS_SERVICE, { strict: false })) {
          throw new PlatformException('Translation module is not loaded');
        }
        const service = this.moduleRef.get(TRANSLATIONS_SERVICE, { strict: false });
        const { namespaces, resources, defaultLocale } = await service.getTranslationsList(
          environmentId,
          organizationId
        );

        return await createLegacyI18nInstance({
          resources,
          namespaces,
          locale: locale || 'en',
          fallbackLng: defaultLocale || 'en',
        });
      }
    } catch (e) {
      Logger.error(e, `Unexpected error while importing enterprise modules`, 'TranslationsService');
    }
  }
}
