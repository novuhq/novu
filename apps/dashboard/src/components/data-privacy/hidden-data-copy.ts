/** Why a value reads `••••••`, on hover of every hidden value. */
export const HIDDEN_VALUE_TOOLTIP = 'Hidden from your role. Owners and Admins can see it.';

/** The Hidden block's default title and body. */
export const HIDDEN_BLOCK_TITLE = 'Hidden from your role';
export const HIDDEN_BLOCK_BODY = 'Owners and Admins can see it.';

/**
 * Why a search filter is locked, on hover: which ID still searches. The subscriber one reads like the API's refusal of
 * such a search.
 */
export const HIDDEN_SEARCH_TOOLTIP = {
  subscriber: 'Hidden values can’t be searched. Search by subscriber ID.',
  conversation: 'Hidden values can’t be searched. Search by conversation ID.',
} as const;
