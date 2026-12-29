import { DEFAULT_LOCALE, ISubscriberResponseDto, isHiddenValue, StepTypeEnum, WorkflowResponseDto } from '@novu/shared';
import { toPreviewSubscriber, type WithRedaction } from '@/components/data-privacy/redaction-note';
import { DEFAULT_STEP_ICON, STEP_TYPE_ICONS } from '../constants/preview-context.constants';
import { ParsedData, PreviewSubscriberData } from '../types/preview-context.types';

export function parseJsonValue(value: string): ParsedData {
  try {
    const parsed = JSON.parse(value || '{}');

    return {
      payload: parsed.payload || {},
      subscriber: parsed.subscriber || {},
      actor: parsed.actor || {},
      steps: parsed.steps || {},
      context: parsed.context || {},
      env: parsed.env || {},
    };
  } catch {
    return {
      payload: {},
      subscriber: {},
      actor: {},
      steps: {},
      context: {},
      env: {},
    };
  }
}

export function createDefaultActorData(locale: string = DEFAULT_LOCALE): PreviewSubscriberData {
  return {
    subscriberId: 'actor-123',
    firstName: 'Jane',
    lastName: 'Actor',
    email: 'actor@example.com',
    phone: '+1234567890',
    avatar: 'https://example.com/avatar.png',
    locale,
    timezone: 'America/New_York',
    data: {},
  };
}

/**
 * The subscriber a picker puts into the preview context. Values Hide hid stay `••••••`, and custom data it hid reads as
 * one `••••••`, by the subscriber's `redaction` note.
 */
export function createSubscriberData(subscriber: WithRedaction<ISubscriberResponseDto>): PreviewSubscriberData {
  return toPreviewSubscriber(
    {
      subscriberId: subscriber.subscriberId,
      firstName: subscriber.firstName || '',
      lastName: subscriber.lastName || '',
      email: subscriber.email || '',
      phone: subscriber.phone || '',
      avatar: subscriber.avatar || '',
      locale: subscriber.locale || DEFAULT_LOCALE,
      timezone: subscriber.timezone || '',
      data: subscriber.data || {},
    },
    subscriber.redaction
  );
}

/**
 * The subscriber without the values Hide hid, to send as a trigger's `to`. A trigger saves what `to` carries onto the
 * subscriber, so a masked value would replace the stored one; left out, the stored one is kept.
 */
export function withoutHiddenValues<T extends Record<string, unknown>>(subscriber: T): Partial<T> {
  return Object.fromEntries(Object.entries(subscriber).filter(([, value]) => !isHiddenValue(value))) as Partial<T>;
}

export function getStepName(workflow?: WorkflowResponseDto, stepId?: string): string {
  const step = workflow?.steps?.find((s) => s.stepId === stepId);
  return step?.name || stepId || 'Unknown Step';
}

export function getStepType(workflow?: WorkflowResponseDto, stepId?: string): StepTypeEnum | undefined {
  const step = workflow?.steps?.find((s) => s.stepId === stepId);
  return step?.type;
}

export function getStepTypeIcon(stepType?: StepTypeEnum) {
  if (!stepType) return DEFAULT_STEP_ICON;

  return STEP_TYPE_ICONS[stepType] || DEFAULT_STEP_ICON;
}
