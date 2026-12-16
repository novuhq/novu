/** The kinds of customer data the Data privacy settings cover. */
export enum DataClassEnum {
  PAYLOAD = 'payload',
  STEP_DATA = 'stepData',
  MESSAGE_CONTENT = 'messageContent',
  SUBSCRIBER_PROFILE = 'subscriberProfile',
  SUBSCRIBER_CREDENTIALS = 'subscriberCredentials',
  CONTEXT_DATA = 'contextData',
  CONVERSATION_CONTENT = 'conversationContent',
}

/** The Hide option that covers a data class. */
export type DataPrivacyHideOption = 'payload' | 'messageContent' | 'subscriber';

export type DataClassDefinition = {
  /** The Hide option that covers it, or null when no setting does yet. */
  hiddenBy: DataPrivacyHideOption | null;
  /** Whether "Sensitive fields only" narrows it to the fields that match the word list. */
  sensitiveFieldsOnly: boolean;
};

export const DATA_CLASS_REGISTRY: Record<DataClassEnum, DataClassDefinition> = {
  [DataClassEnum.PAYLOAD]: { hiddenBy: 'payload', sensitiveFieldsOnly: true },
  [DataClassEnum.STEP_DATA]: { hiddenBy: 'payload', sensitiveFieldsOnly: true },
  [DataClassEnum.MESSAGE_CONTENT]: { hiddenBy: 'messageContent', sensitiveFieldsOnly: false },
  [DataClassEnum.SUBSCRIBER_PROFILE]: { hiddenBy: 'subscriber', sensitiveFieldsOnly: false },
  [DataClassEnum.SUBSCRIBER_CREDENTIALS]: { hiddenBy: 'subscriber', sensitiveFieldsOnly: false },
  [DataClassEnum.CONTEXT_DATA]: { hiddenBy: null, sensitiveFieldsOnly: false },
  [DataClassEnum.CONVERSATION_CONTENT]: { hiddenBy: 'messageContent', sensitiveFieldsOnly: false },
};
