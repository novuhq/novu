import { HIDDEN_CONVERSATION_SEARCH_MESSAGE, HIDDEN_SEARCH_MESSAGE } from '@novu/shared';

/** Why a value reads `••••••`, on hover of every hidden value. */
export const HIDDEN_VALUE_TOOLTIP = 'Hidden from your role. Owners and Admins can see it.';

/** The Hidden block's default title and body. */
export const HIDDEN_BLOCK_TITLE = 'Hidden from your role';
export const HIDDEN_BLOCK_BODY = 'Owners and Admins can see it.';

/** Why a search filter is locked, on hover: which ID still searches. The subscriber one is the API's 403 text. */
export const HIDDEN_SEARCH_TOOLTIP = {
  subscriber: HIDDEN_SEARCH_MESSAGE,
  conversation: HIDDEN_CONVERSATION_SEARCH_MESSAGE,
} as const;
