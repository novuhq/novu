import { ContextPayload, ISubscriberResponseDto, SubscriberDto, WorkflowResponseDto } from '@novu/shared';
import { JSONSchema7 } from 'json-schema';
import type { PreviewSubscriber } from '@/components/data-privacy/redaction-note';

export type PayloadData = Record<string, unknown>;
/** A subscriber in the preview context. Custom data Hide hid reads as one `••••••`. */
export type PreviewSubscriberData = PreviewSubscriber<Partial<SubscriberDto>>;
export type StepsData = Record<string, unknown>;

export type PreviewContextPanelProps = {
  workflow?: WorkflowResponseDto;
  value: string;
  onChange: (value: string) => Error | null;
  subscriberData?: Record<string, unknown>;
  currentStepId?: string;
  selectedLocale?: string;
  onLocaleChange?: (locale: string) => void;
};

export type EnvData = Record<string, string>;

export type ParsedData = {
  payload: PayloadData;
  subscriber: PreviewSubscriberData;
  actor: PreviewSubscriberData;
  steps: StepsData;
  context: ContextPayload;
  env: EnvData;
};

export type ValidationErrors = {
  payload: string | null;
  subscriber: string | null;
  actor: string | null;
  steps: string | null;
  context: string | null;
  env: string | null;
};

export type AccordionSectionProps = {
  errors: ValidationErrors;
  localParsedData: ParsedData;
  workflow?: WorkflowResponseDto;
  onUpdate: (section: keyof ParsedData, data: PayloadData | PreviewSubscriberData | StepsData | ContextPayload) => void;
};

export type PayloadSectionProps = AccordionSectionProps & {
  schema?: JSONSchema7;
  onClearPersisted?: () => void;
  hasDigestStep?: boolean;
};

export type StepResultsSectionProps = AccordionSectionProps & {
  currentStepId?: string;
};

export type ActorSectionProps = Omit<AccordionSectionProps, 'errors' | 'localParsedData' | 'onUpdate'> & {
  error: string | null;
  actor: PreviewSubscriberData;
  schema?: JSONSchema7;
  onUpdate: (section: 'actor', data: PreviewSubscriberData) => void;
  onActorSelect: (subscriber: ISubscriberResponseDto) => void;
  onClearPersisted?: () => void;
};

export type SubscriberSectionProps = Omit<AccordionSectionProps, 'errors' | 'localParsedData' | 'onUpdate'> & {
  error: string | null;
  subscriber: PreviewSubscriberData;
  schema?: JSONSchema7;
  onUpdate: (section: 'subscriber', data: PreviewSubscriberData) => void;
  onSubscriberSelect: (subscriber: ISubscriberResponseDto) => void;
  onClearPersisted?: () => void;
  onEditSubscriber?: () => void;
};

export type ContextSectionProps = Omit<AccordionSectionProps, 'errors' | 'localParsedData' | 'onUpdate'> & {
  error: string | null;
  context: ContextPayload;
  schema?: JSONSchema7;
  onUpdate: (section: 'context', data: ContextPayload) => void;
  onClearPersisted?: () => void;
  className?: string;
};

export type EnvSectionProps = {
  schema?: JSONSchema7;
  env: EnvData;
  onUpdate: (section: 'env', data: EnvData) => void;
};
