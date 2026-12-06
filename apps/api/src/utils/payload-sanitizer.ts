const SENSITIVE_KEYS = ['password', 'token', 'secret', 'apikey', 'email', 'phone', 'bearer'];
const MAX_PAYLOAD_SIZE = 51200; // 50KB

export function sanitizePayload(payload: Record<string, unknown>, maxLength: number = MAX_PAYLOAD_SIZE): string {
  if (!payload) return '';

  try {
    let str = JSON.stringify(payload);
    if (str.length > maxLength) {
      str = `${str.slice(0, maxLength)}...`;
    }

    return str;
  } catch {
    return '[Unserializable Payload]';
  }
}
