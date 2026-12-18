import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyNovuSignature } from './signature.js';

const SECRET = 'super-secret-key';
const NOW = 1_700_000_000_000;
const BODY = JSON.stringify({ conversationId: 'c1', event: 'onMessage' });

function v1(timestamp: number, secret = SECRET): string {
  return createHmac('sha256', secret).update(`${timestamp}.${BODY}`).digest('hex');
}

const verify = (header: string) => verifyNovuSignature(header, BODY, SECRET, { now: () => NOW });

describe('deprecated verifyNovuSignature (v1 only)', () => {
  it('accepts a later v1 signed with this secret when an earlier v1 used another key', () => {
    expect(verify(`t=${NOW},v1=${v1(NOW, 'rotated-out-key')},v1=${v1(NOW)}`)).toBe(true);
  });

  it('refuses a timestamp more than 30 s in the future', () => {
    expect(verify(`t=${NOW + 31_000},v1=${v1(NOW + 31_000)}`)).toBe(false);
  });

  it('refuses malformed headers and non-hex signatures without throwing', () => {
    for (const header of ['', 'garbage', `t=${NOW}`, `v1=${v1(NOW)}`, `t=${NOW},v1=${'g'.repeat(64)}`]) {
      expect(verify(header)).toBe(false);
    }
  });
});
