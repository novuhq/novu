/**
 * How a signing secret is written, which is how Novu decodes it into the key: the string's own bytes, or the bytes a
 * base64 or hex string stands for (a binary key, such as one held in AWS KMS).
 */
export type SecretEncoding = 'text' | 'base64' | 'hex';

const SECRET_BYTES = 32;

/** Unknown or unset reads as text, as the providers read it. */
export function toSecretEncoding(value: unknown): SecretEncoding {
  return value === 'base64' || value === 'hex' ? value : 'text';
}

/**
 * A random secret for signing or checking webhook calls: 32 bytes from the browser's CSPRNG, written in the encoding
 * Novu decodes it with. Text gets base64url, which is safe to paste anywhere; base64 gets standard, padded base64.
 */
export function generateSecret(encoding: SecretEncoding = 'text'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SECRET_BYTES));

  if (encoding === 'hex') return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

  const base64 = btoa(String.fromCharCode(...bytes));
  if (encoding === 'base64') return base64;

  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Why the secret can't be read in the encoding, or undefined when it can. Novu's decoders are lenient (hex stops at
 * the first non-hex character, base64 takes URL-safe characters), so a mismatch signs with the wrong key instead of
 * failing; and the user's server decodes the secret too, often strictly.
 */
export function getSecretEncodingError(secret: string, encoding: SecretEncoding): string | undefined {
  if (encoding === 'hex') {
    return /^[0-9a-f]+$/i.test(secret) && secret.length % 2 === 0
      ? undefined
      : 'A HEX secret takes only 0–9 and a–f, in pairs. Generate one, or choose Text.';
  }

  if (encoding === 'base64') {
    try {
      // atob is strict: it refuses URL-safe characters and stray symbols, as a server's decoder would.
      if (/^[A-Za-z0-9+/]+={0,2}$/.test(secret) && atob(secret).length > 0) return undefined;
    } catch {
      // Not base64; reported below.
    }

    return 'This isn’t valid Base-64. Generate one, or choose Text.';
  }

  return undefined;
}
