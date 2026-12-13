import { Writable } from 'node:stream';
import pinoHttp, { type Options as PinoHttpOptions } from 'pino-http';
import { describe, expect, it } from 'vitest';
import { createNestLoggingModuleOptions } from './index';

type LogLine = {
  msg?: string;
  req?: { headers?: Record<string, unknown> };
  res?: { headers?: Record<string, unknown> };
};

const options = createNestLoggingModuleOptions({ serviceName: 'test', version: '0.0.0', silent: true })
  .pinoHttp as PinoHttpOptions;

/** A logger set up as the apps set up theirs, writing its lines to an array instead of stdout. */
function createRequestLogger() {
  const lines: LogLine[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        lines.push(JSON.parse(line));
      }
      callback();
    },
  });
  const { logger } = pinoHttp({ ...options, level: 'info', transport: undefined }, stream);

  return { logger, lines };
}

describe('createNestLoggingModuleOptions', () => {
  it('leaves credentials out of the request headers on every line logged during a request', () => {
    const { logger, lines } = createRequestLogger();
    const request = {
      method: 'POST',
      url: '/v1/organizations',
      headers: { host: 'api.novu.test', authorization: 'ApiKey secret', cookie: 'session_token=secret' },
    };

    logger.child({ req: request }).info('Created organization');

    expect(lines[0].msg).toBe('Created organization');
    expect(lines[0].req?.headers).toEqual({ host: 'api.novu.test' });
  });

  it('leaves the cookies a response sets out of the log', () => {
    const { logger, lines } = createRequestLogger();
    const response = {
      statusCode: 200,
      headersSent: true,
      getHeaders: () => ({ 'content-type': 'application/json', 'set-cookie': ['session_token=secret'] }),
    };

    logger.info({ res: response }, 'Request completed');

    expect(lines[0].res?.headers).toEqual({ 'content-type': 'application/json' });
  });
});
