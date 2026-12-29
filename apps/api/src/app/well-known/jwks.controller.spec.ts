import { execFile } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';
import { VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { expect } from 'chai';

const PATHS = ['/api/.well-known/jwks.json', '/.well-known/jwks.json'];
type Answer = { status: number; hasKeys: boolean };

async function serveAndRequest(): Promise<Record<string, Answer>> {
  const { CONTEXT_PATH } = await import('../../config/env.config');
  const { JwksController } = await import('./jwks.controller');
  const { NovuTokens } = await import('../shared/services/novu-tokens.service');
  const moduleRef = await Test.createTestingModule({
    controllers: [JwksController],
    providers: [NovuTokens],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.enableVersioning({ type: VersioningType.URI, prefix: `${CONTEXT_PATH}v`, defaultVersion: '1' });
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  const answers: Record<string, Answer> = {};
  for (const path of PATHS) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    const body = response.ok ? await response.json() : undefined;
    answers[path] = { status: response.status, hasKeys: Array.isArray(body?.keys) && body.keys.length > 0 };
  }
  await app.close();

  return answers;
}

async function inFreshProcess(apiContextPath: string): Promise<Record<string, Answer>> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['-r', require.resolve('@novu/testing/swc-register'), __filename],
    {
      env: {
        ...process.env,
        NODE_ENV: 'test',
        GLOBAL_CONTEXT_PATH: '',
        API_CONTEXT_PATH: apiContextPath,
        JWT_SECRET: 'jwks-controller-spec-secret',
        NOVU_TOKEN_SIGNING_KEYS: '',
        JWKS_SPEC_CHILD: '1',
      },
      encoding: 'utf8',
      timeout: 30_000,
    }
  );

  return JSON.parse(stdout.trim().split('\n').pop() as string);
}

if (process.env.JWKS_SPEC_CHILD) {
  serveAndRequest().then(
    (answers) => {
      process.stdout.write(`${JSON.stringify(answers)}\n`);
      process.exit(0);
    },
    (error) => {
      console.error(error);
      process.exit(1);
    }
  );
} else {
  describe('GET .well-known/jwks.json', function () {
    this.timeout(60_000);
    const served = { status: 200, hasKeys: true };
    let withContextPath: Record<string, Answer>;
    let withoutContextPath: Record<string, Answer>;

    before(async () => {
      [withContextPath, withoutContextPath] = await Promise.all([inFreshProcess('api'), inFreshProcess('')]);
    });

    it('is served under the API context path and at the root when API_CONTEXT_PATH is set', () => {
      expect(withContextPath['/api/.well-known/jwks.json']).to.deep.equal(served);
      expect(withContextPath['/.well-known/jwks.json']).to.deep.equal(served);
    });

    it('is served only at the root when API_CONTEXT_PATH is not set', () => {
      expect(withoutContextPath['/.well-known/jwks.json']).to.deep.equal(served);
      expect(withoutContextPath['/api/.well-known/jwks.json'].status).to.equal(404);
    });
  });
}
