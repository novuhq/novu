import { timingSafeEqual } from 'node:crypto';

export function areSecretsEqual(expected: string | null | undefined, provided: string | null | undefined): boolean {
  if (!expected || typeof provided !== 'string' || provided.length !== expected.length) {
    return false;
  }

  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);

  return expectedBuffer.length === providedBuffer.length && timingSafeEqual(expectedBuffer, providedBuffer);
}

export function areHexDigestsEqual(expected: string | null | undefined, provided: string | null | undefined): boolean {
  if (typeof expected !== 'string' || typeof provided !== 'string') {
    return false;
  }

  if (expected.length !== provided.length) {
    return false;
  }

  const expectedBuffer = Buffer.from(expected, 'hex');
  const providedBuffer = Buffer.from(provided, 'hex');

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return timingSafeEqual(expectedBuffer, providedBuffer);
}
