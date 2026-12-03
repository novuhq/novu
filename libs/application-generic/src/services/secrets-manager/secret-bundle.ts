/**
 * Parses a secret bundle (a JSON object of secret names to values) into the
 * string record that is merged into `process.env`.
 *
 * `source` names where the bundle came from and is the only variable part of
 * the errors thrown here. The input never reaches an error: a boot failure is
 * logged and forwarded to New Relic, and the message of Node's own
 * `JSON.parse` error can quote the text it failed on.
 */
export function parseSecretBundle(raw: string, source: string): Record<string, string> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    // No error binding and no `cause`, so nothing of the original error survives.
    throw new Error(`${source} is not valid JSON.`);
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${source} must be a JSON object of secret names to values.`);
  }

  // Hydrating in-memory (no .env round-trip) means no escaping: multi-line PEM
  // secrets keep their real newlines, so consumers can pass them straight to crypto APIs.
  return Object.fromEntries(
    Object.entries(parsed).map(([key, value]) => [key, value === undefined || value === null ? '' : String(value)])
  );
}
