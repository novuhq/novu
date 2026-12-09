/** A secret key's ending as the API keys page writes it, such as `…1a2b`; nothing for a request without a key. */
export function formatApiKeyEnding(apiKeyLast4: string | null): string | undefined {
  return apiKeyLast4 ? `…${apiKeyLast4}` : undefined;
}

/**
 * What the key-ending filter keeps of its input: its last 4 letters and digits. A key ending copied from the API keys
 * page (`…1a2b`) works, and a whole key pasted by mistake never reaches the URL.
 */
export function toApiKeyLast4(input: string): string {
  return input.replace(/[^a-zA-Z0-9]/g, '').slice(-4);
}

/** The key ending a typed one filters by: itself once whole (4 letters or digits, as the API requires), none before. */
export function toApiKeyLast4Filter(text: string): string {
  return /^[a-zA-Z0-9]{4}$/.test(text) ? text : '';
}
