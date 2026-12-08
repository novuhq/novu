/**
 * Reads a secret that may hold several values separated by commas, spaces or newlines, so it can be rotated
 * without switching every service at once. The first value signs or sends; every value verifies.
 * Rotate `old,new` -> `new,old` -> `new`, rolling each step out to every service before the next.
 *
 * Imports nothing, so Cloudflare workers can import this file by relative path.
 */
export function parseSecretList(value: string | undefined): string[] {
  return value?.split(/[\s,]+/).filter(Boolean) ?? [];
}
