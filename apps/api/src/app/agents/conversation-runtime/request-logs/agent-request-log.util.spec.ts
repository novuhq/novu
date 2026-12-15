import { expect } from 'chai';
import {
  AGENT_LOG_TRUNCATION_MARKER,
  agentLogPath,
  capLogBody,
  platformApiLogStatus,
  sanitizeLogId,
  toLogBody,
} from './agent-request-log.util';

describe('agent request log utils', () => {
  describe('platformApiLogStatus', () => {
    it("keeps Novu's status when the platform succeeded", () => {
      expect(platformApiLogStatus({ novuStatus: 200, platformStatus: 200, outcome: { ok: true } })).to.equal(200);
    });

    it('is 424 when the platform answered ok: false inside an HTTP 200', () => {
      expect(
        platformApiLogStatus({
          novuStatus: 200,
          platformStatus: 200,
          outcome: { ok: false, error: 'cannot_unfurl_url' },
        })
      ).to.equal(424);
    });

    it('is 429 when the platform rate limited the call, by status or by error code', () => {
      expect(platformApiLogStatus({ novuStatus: 200, platformStatus: 429 })).to.equal(429);
      expect(
        platformApiLogStatus({ novuStatus: 200, platformStatus: 200, outcome: { ok: false, error: 'ratelimited' } })
      ).to.equal(429);
    });

    it('is 502 when the platform answered 5xx or did not answer in time', () => {
      expect(platformApiLogStatus({ novuStatus: 200, platformStatus: 503 })).to.equal(502);
      expect(platformApiLogStatus({ novuStatus: 422, timedOut: true })).to.equal(502);
    });

    it("keeps Novu's own error when the platform was never called", () => {
      expect(platformApiLogStatus({ novuStatus: 403 })).to.equal(403);
      expect(platformApiLogStatus({ novuStatus: 404 })).to.equal(404);
    });
  });

  describe('capLogBody', () => {
    it('keeps a body under the limit as is', () => {
      expect(capLogBody('{"a":1}', 64)).to.equal('{"a":1}');
    });

    it('cuts a body over the limit and marks it', () => {
      const capped = capLogBody('x'.repeat(200), 100);

      expect(Buffer.byteLength(capped)).to.be.at.most(100);
      expect(capped.endsWith(AGENT_LOG_TRUNCATION_MARKER)).to.equal(true);
    });

    it('never leaves half a multi-byte character', () => {
      const capped = capLogBody('é'.repeat(200), 101);

      expect(capped).not.to.include('�');
      expect(Buffer.byteLength(capped)).to.be.at.most(101);
    });

    it('caps at 64 KB by default', () => {
      const capped = capLogBody('y'.repeat(100 * 1024));

      expect(Buffer.byteLength(capped)).to.be.at.most(64 * 1024);
      expect(capped.endsWith(AGENT_LOG_TRUNCATION_MARKER)).to.equal(true);
    });
  });

  describe('toLogBody', () => {
    it('redacts credential fields anywhere in a JSON body', () => {
      const body = toLogBody(
        JSON.stringify({ token: 'xoxb-1', event: { type: 'link_shared', nested: { Authorization: 'Bearer 1' } } })
      );

      expect(JSON.parse(body)).to.deep.equal({
        token: '[redacted]',
        event: { type: 'link_shared', nested: { Authorization: '[redacted]' } },
      });
    });

    it('redacts an object body (a platform API request)', () => {
      expect(JSON.parse(toLogBody({ path: '/chat.unfurl', body: { token: 'xoxb-1', channel: 'C1' } }))).to.deep.equal({
        path: '/chat.unfurl',
        body: { token: '[redacted]', channel: 'C1' },
      });
    });

    it('turns a form body into JSON and redacts inside its JSON fields', () => {
      const payload = JSON.stringify({
        type: 'block_actions',
        token: 'legacy',
        trigger_id: '1.2',
        response_url: 'https://hooks.slack.com/actions/T1/1/abc',
      });
      const raw = new URLSearchParams({ payload, token: 'legacy' }).toString();

      expect(JSON.parse(toLogBody(Buffer.from(raw)))).to.deep.equal({
        payload: { type: 'block_actions', token: '[redacted]', trigger_id: '1.2', response_url: '[redacted]' },
        token: '[redacted]',
      });
    });

    it('redacts the response_url of a slash command form body', () => {
      const raw = 'command=%2Fdeploy&text=prod&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1%2F1%2Fabc';

      expect(JSON.parse(toLogBody(raw))).to.deep.equal({
        command: '/deploy',
        text: 'prod',
        response_url: '[redacted]',
      });
    });

    it('checks a long form-like body in linear time', () => {
      const started = Date.now();
      toLogBody(`a=b${'&%='.repeat(20000)}`);

      expect(Date.now() - started).to.be.below(500);
    });

    it('keeps other text as is and an empty body empty', () => {
      expect(toLogBody('plain text body')).to.equal('plain text body');
      expect(toLogBody(undefined)).to.equal('');
      expect(toLogBody('')).to.equal('');
    });
  });

  it('labels a row with the platform and what happened', () => {
    expect(agentLogPath('slack', 'link_shared')).to.equal('slack · link_shared');
    expect(agentLogPath('slack', 'chat.unfurl')).to.equal('slack · chat.unfurl');
    expect(agentLogPath(undefined, undefined)).to.equal('unknown · unknown');
  });

  it('keeps ids only when they look like ids', () => {
    expect(sanitizeLogId('Ev0CQGBE6KN3')).to.equal('Ev0CQGBE6KN3');
    expect(sanitizeLogId('block_actions:1.2')).to.equal('block_actions:1.2');
    expect(sanitizeLogId(123)).to.equal('123');
    expect(sanitizeLogId('has spaces')).to.equal(undefined);
    expect(sanitizeLogId('a'.repeat(100))).to.equal('a'.repeat(100));
    expect(sanitizeLogId('a'.repeat(101))).to.equal(undefined);
    expect(sanitizeLogId(['Ev1'])).to.equal(undefined);
  });
});
