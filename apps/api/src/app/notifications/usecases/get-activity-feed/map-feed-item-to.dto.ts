import {
  FieldFilterPartDto,
  FilterPartsDto,
  getEffectiveJobOverrides,
  OnlineInLastFilterPartDto,
  PreviousStepFilterPartDto,
  RealtimeOnlineFilterPartDto,
  RedactionNoteDto,
  StepFilterDto,
  TenantFilterPartDto,
  WebhookFilterPartDto,
} from '@novu/application-generic';
import {
  ExecutionDetailFeedItem,
  JobFeedItem,
  NotificationFeedItemEntity,
  NotificationStepEntity,
  StepFilter,
  SubscriberFeedItem,
  TemplateFeedItem,
} from '@novu/dal';
import {
  createSensitiveFieldMatcher,
  DigestTypeEnum,
  FilterParts,
  FilterPartTypeEnum,
  IDigestRegularMetadata,
  IDigestTimedMetadata,
  IWorkflowStepMetadata,
  ProvidersIdEnum,
  SeverityLevelEnum,
  StepTypeEnum,
} from '@novu/shared';
import { MessageTemplateDto } from '../../../shared/dtos/message.template.dto';
import { listFilteredFields, toFilteredNote } from '../../../shared/utils/filtered-fields';
import {
  ActivityNotificationExecutionDetailResponseDto,
  ActivityNotificationJobResponseDto,
  ActivityNotificationResponseDto,
  ActivityNotificationStepResponseDto,
  ActivityNotificationSubscriberResponseDto,
  ActivityNotificationTemplateResponseDto,
  DigestMetadataDto,
} from '../../dtos/activities-response.dto';

function buildSubscriberDto(subscriber: SubscriberFeedItem): ActivityNotificationSubscriberResponseDto {
  return {
    _id: subscriber._id,
    subscriberId: subscriber.subscriberId,
    email: subscriber.email,
    firstName: subscriber.firstName,
    lastName: subscriber.lastName,
    phone: subscriber.phone,
  };
}

function buildTemplate(template: TemplateFeedItem): ActivityNotificationTemplateResponseDto {
  return {
    _id: template._id,
    name: template.name,
    triggers: template.triggers,
    origin: template.origin,
  };
}

export type MapFeedItemOptions = {
  /** Keep the raw data of execution details. It can hold the provider's credentials, so it is left out unless asked. */
  includeRawTraces?: boolean;
};

export function mapFeedItemToDto(
  entity: NotificationFeedItemEntity,
  { includeRawTraces = false }: MapFeedItemOptions = {}
): ActivityNotificationResponseDto {
  return {
    _digestedNotificationId: entity._digestedNotificationId,
    _environmentId: entity._environmentId,
    _id: entity._id,
    _organizationId: entity._organizationId,
    _subscriberId: entity._subscriberId,
    _templateId: entity._templateId,
    topics: entity.topics?.map((topic) => ({
      _topicId: topic._topicId,
      topicKey: topic.topicKey,
    })),
    channels: entity.channels,
    createdAt: entity.createdAt,
    jobs: entity.jobs.map((job) => mapJobToDto(job, entity, includeRawTraces)),
    tags: entity.tags,
    transactionId: entity.transactionId,
    updatedAt: entity.updatedAt,
    controls: entity.controls as Record<string, unknown>,
    payload: entity.payload as Record<string, unknown>,
    // Read from the notification only: overrides of older runs are migrated onto their notification.
    overrides: entity.overrides,
    to: entity.to as Record<string, unknown>,
    subscriber: entity.subscriber ? buildSubscriberDto(entity.subscriber) : undefined,
    template: entity.template ? buildTemplate(entity.template) : undefined,
    severity: entity.severity ?? SeverityLevelEnum.NONE,
    critical: entity.critical,
    contextKeys: entity.contextKeys,
    redaction: getFilteredNote(entity),
  };
}

/** The run's payload and override values Filter replaced when it ended, found with the run's own words. */
function getFilteredNote({
  payload,
  overrides,
  sensitiveFields,
}: NotificationFeedItemEntity): RedactionNoteDto | undefined {
  if (!sensitiveFields?.length) {
    return undefined;
  }

  return toFilteredNote(listFilteredFields({ payload, overrides }, createSensitiveFieldMatcher(sensitiveFields)));
}

function isNestedStepFilter(child: FilterParts | StepFilter): child is StepFilter {
  if ('on' in child && typeof child.on === 'string') {
    return false;
  }

  return Array.isArray(child.children);
}

function mapChildFilterToDto(filterPart: FilterParts): FilterPartsDto {
  switch (filterPart.on) {
    case FilterPartTypeEnum.SUBSCRIBER:
    case FilterPartTypeEnum.PAYLOAD:
      return {
        ...filterPart,
        on: filterPart.on, // Ensure the correct enum value is set
      } as FieldFilterPartDto;

    case FilterPartTypeEnum.WEBHOOK:
      return {
        ...filterPart,
        on: FilterPartTypeEnum.WEBHOOK,
      } as WebhookFilterPartDto;

    case FilterPartTypeEnum.IS_ONLINE:
      return {
        ...filterPart,
        on: FilterPartTypeEnum.IS_ONLINE,
      } as RealtimeOnlineFilterPartDto;

    case FilterPartTypeEnum.IS_ONLINE_IN_LAST:
      return {
        ...filterPart,
        on: FilterPartTypeEnum.IS_ONLINE_IN_LAST,
      } as OnlineInLastFilterPartDto;

    case FilterPartTypeEnum.PREVIOUS_STEP:
      return {
        ...filterPart,
        on: FilterPartTypeEnum.PREVIOUS_STEP,
      } as PreviousStepFilterPartDto;

    case FilterPartTypeEnum.TENANT:
      return {
        ...filterPart,
        on: FilterPartTypeEnum.TENANT,
      } as TenantFilterPartDto;

    default: {
      const unknownFilterPart = filterPart as FilterParts;

      throw new Error(`Unknown filter part type: ${String(unknownFilterPart.on)}`);
    }
  }
}

function mapStepFilterToDto(stepFilter: StepFilter): StepFilterDto[] {
  const directChildren: FilterPartsDto[] = [];
  const nestedFilters: StepFilterDto[] = [];

  for (const child of stepFilter.children ?? []) {
    if (isNestedStepFilter(child)) {
      nestedFilters.push(...mapStepFilterToDto(child));
      continue;
    }

    directChildren.push(mapChildFilterToDto(child));
  }

  if (directChildren.length === 0 && nestedFilters.length > 0) {
    if (stepFilter.isNegated) {
      return nestedFilters.map((nestedFilter) => ({
        ...nestedFilter,
        isNegated: Boolean(stepFilter.isNegated) !== Boolean(nestedFilter.isNegated),
      }));
    }

    return nestedFilters;
  }

  const currentFilter: StepFilterDto = {
    children: directChildren,
    isNegated: stepFilter.isNegated,
    type: stepFilter.type,
    value: stepFilter.value,
  };

  return [currentFilter, ...nestedFilters];
}

function mapStepFiltersToDto(filters: StepFilter[]): StepFilterDto[] {
  return filters.flatMap((filter) => mapStepFilterToDto(filter));
}

function convertStepToResponse(step: NotificationStepEntity): ActivityNotificationStepResponseDto {
  const responseDto = new ActivityNotificationStepResponseDto();

  responseDto._id = step._id || '';
  responseDto.active = step.active || false;
  responseDto.replyCallback = step.replyCallback;
  responseDto.controlVariables = step.controlVariables;
  responseDto.metadata = step.metadata;
  responseDto.issues = step.issues;
  responseDto._templateId = step._templateId || '';
  responseDto.name = step.name;
  responseDto.stepId = step.stepId;
  responseDto._parentId = step._parentId || null;

  // Map filters
  responseDto.filters = mapStepFiltersToDto(step.filters || []);
  // Map template if exists
  if (step.template) {
    const messageTemplateDto = new MessageTemplateDto();
    messageTemplateDto.type = step.template.type;
    messageTemplateDto.content = step.template.content;
    messageTemplateDto.contentType = step.template.contentType;
    messageTemplateDto.cta = step.template.cta;
    messageTemplateDto.actor = step.template.actor;
    messageTemplateDto.variables = step.template.variables;
    messageTemplateDto._feedId = step.template._feedId;
    messageTemplateDto._layoutId = step.template._layoutId;
    messageTemplateDto.name = step.template.name;
    messageTemplateDto.subject = step.template.subject;
    messageTemplateDto.title = step.template.title;
    messageTemplateDto.preheader = step.template.preheader;
    messageTemplateDto.senderName = step.template.senderName;
    messageTemplateDto._creatorId = step.template._creatorId;

    responseDto.template = messageTemplateDto;
  }

  if (step.variants) {
    responseDto.variants = step.variants.map((variant) => convertStepToResponse(variant));
  }

  return responseDto;
}

function isDigestRegularMetadata(item: IWorkflowStepMetadata): item is IDigestRegularMetadata {
  return 'type' in item && (item.type === DigestTypeEnum.REGULAR || item.type === DigestTypeEnum.BACKOFF);
}

function isDigestTimedMetadata(item: IWorkflowStepMetadata): item is IDigestTimedMetadata {
  return 'type' in item && item.type === DigestTypeEnum.TIMED;
}

function mapDigest(
  digestData?:
    | (IWorkflowStepMetadata & {
        events?: Record<string, unknown>[];
      })
    | string
    | null
): DigestMetadataDto | undefined {
  if (!digestData) {
    return undefined;
  }

  const digestItem =
    typeof digestData === 'string'
      ? (JSON.parse(digestData) as IWorkflowStepMetadata & {
          events?: Record<string, unknown>[];
        })
      : digestData;

  if (!digestItem) {
    return undefined;
  }

  // Type guarding and mapping based on the type of item
  if (isDigestRegularMetadata(digestItem)) {
    // If it's IDigestRegularMetadata
    return {
      digestKey: digestItem.digestKey,
      amount: digestItem.amount,
      unit: digestItem.unit,
      events: digestItem.events || [], // Default to an empty array if no events are provided
      type: digestItem.type, // Set the type as either REGULAR or BACKOFF
      backoff: digestItem.backoff,
      backoffAmount: digestItem.backoffAmount,
      backoffUnit: digestItem.backoffUnit,
      updateMode: digestItem.updateMode, // Set update mode if available
    };
  }
  if (isDigestTimedMetadata(digestItem)) {
    return {
      digestKey: digestItem.digestKey,
      amount: digestItem.amount,
      unit: digestItem.unit,
      events: digestItem.events || [], // Default to an empty array if no events are provided
      type: DigestTypeEnum.TIMED, // Set the type as TIMED
      timed: {
        atTime: digestItem.timed?.atTime,
        weekDays: digestItem.timed?.weekDays,
        monthDays: digestItem.timed?.monthDays,
        ordinal: digestItem.timed?.ordinal,
        ordinalValue: digestItem.timed?.ordinalValue,
        monthlyType: digestItem.timed?.monthlyType,
        cronExpression: digestItem.timed?.cronExpression,
        untilDate: digestItem.timed?.untilDate,
      },
    };
  }

  return undefined;
}

function mapJobToDto(
  item: JobFeedItem,
  notification: NotificationFeedItemEntity,
  includeRawTraces: boolean
): ActivityNotificationJobResponseDto {
  return {
    _id: item._id,
    type: item.type as StepTypeEnum,
    digest: mapDigest(item.digest),
    executionDetails: item.executionDetails.map((detail) => convertExecutionDetail(detail, includeRawTraces)),
    step: convertStepToResponse(item.step),
    overrides: getEffectiveJobOverrides(item, notification),
    payload: item.payload,
    providerId: item.providerId as ProvidersIdEnum,
    status: item.status,
    updatedAt: item.updatedAt,
    scheduleExtensionsCount: item.scheduleExtensionsCount,
  };
}

function convertExecutionDetail(
  entity: ExecutionDetailFeedItem,
  includeRawTraces: boolean
): ActivityNotificationExecutionDetailResponseDto {
  return {
    _id: entity._id,
    detail: entity.detail,
    isRetry: entity.isRetry,
    isTest: entity.isTest,
    providerId: entity.providerId as ProvidersIdEnum,
    source: entity.source,
    status: entity.status,
    raw: includeRawTraces ? entity.raw || undefined : undefined,
    createdAt: entity.createdAt,
  };
}
