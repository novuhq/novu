import { VerifyCredentialsStatusEnum } from '@novu/stateless';
import { describe, expect, test } from 'vitest';
import { classifySmtpVerification } from './verify-smtp-credentials';

describe('classifySmtpVerification', () => {
  test.each([
    ['a refused login', { code: 'EAUTH', responseCode: 535 }, VerifyCredentialsStatusEnum.INVALID],
    ['a connection failure', { code: 'ECONNECTION' }, VerifyCredentialsStatusEnum.UNREACHABLE],
    ['a timeout', { code: 'ETIMEDOUT' }, VerifyCredentialsStatusEnum.UNREACHABLE],
    ['an unknown host', { code: 'ENOTFOUND' }, VerifyCredentialsStatusEnum.UNREACHABLE],
    ['a temporary SMTP reply', { code: 'EENVELOPE', responseCode: 421 }, VerifyCredentialsStatusEnum.UNREACHABLE],
    ['a TLS setup error', { code: 'ETLS' }, VerifyCredentialsStatusEnum.INCONCLUSIVE],
    ['an unknown error', new Error('boom'), VerifyCredentialsStatusEnum.INCONCLUSIVE],
  ])('maps %s', (_label, error, expected) => {
    expect(classifySmtpVerification(undefined, error)).toBe(expected);
  });
});
