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

/** Whether the filter holds a whole key ending, the only kind the API accepts; a shorter one is still being typed. */
export function isApiKeyLast4(value: string): boolean {
  return /^[a-zA-Z0-9]{4}$/.test(value);
}
