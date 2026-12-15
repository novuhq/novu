import { BadGatewayException, InternalServerErrorException } from '@nestjs/common';
import { expect } from 'chai';
import { toDeliveryError } from '../util/delivery-error.util';
import { shouldSkipCapture } from './capture-agent-sentry';

function slackApiError(code: string): Error {
  return Object.assign(new Error(`An API error occurred: ${code}`), {
    code: 'slack_webapi_platform_error',
    data: { ok: false, error: code },
  });
}

function captureDeliveryError(err: unknown): unknown {
  try {
    toDeliveryError(err);
  } catch (error) {
    return error;
  }

  throw new Error('toDeliveryError did not throw');
}

describe('shouldSkipCapture', () => {
  for (const code of ['invalid_auth', 'not_authed', 'token_revoked', 'token_expired', 'account_inactive']) {
    it(`skips a raw Slack ${code} error`, () => {
      expect(shouldSkipCapture(slackApiError(code))).to.equal(true);
    });
  }

  it('skips a Slack credential error wrapped as a 502 delivery error', () => {
    const wrapped = captureDeliveryError(slackApiError('invalid_auth'));

    expect(wrapped).to.be.instanceOf(BadGatewayException);
    expect(shouldSkipCapture(wrapped)).to.equal(true);
  });

  it('still reports other Slack API errors', () => {
    expect(shouldSkipCapture(slackApiError('ratelimited'))).to.equal(false);
    expect(shouldSkipCapture(captureDeliveryError(slackApiError('internal_error')))).to.equal(false);
  });

  it('still reports unexpected errors and 5xx exceptions', () => {
    expect(shouldSkipCapture(new Error('boom'))).to.equal(false);
    expect(shouldSkipCapture(new InternalServerErrorException())).to.equal(false);
  });
});
