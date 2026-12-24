import { inspect } from 'node:util';
import { expect } from 'chai';
import type { MockInstance } from 'vitest';

const INJECTED = 'NOVU_SECRETS_JSON';
// Short on purpose: Node quotes only about ten characters around a parse error.
const SENTINEL = 'ZQ7SNTL';
const BOOT_VARIABLES = [INJECTED, 'SECRET_NAME', 'NOVU_ENTERPRISE', 'NOVU_REGION', 'IS_SELF_HOSTED'];
const BUNDLE_KEYS = ['SPEC_DB_URL', 'SPEC_API_KEY', 'SPEC_PORT', 'SPEC_FLAG', 'SPEC_NULL', 'SPEC_PEM'];

const awsSdk = vi.hoisted(() => ({
  imports: 0,
  clientConfigs: [] as unknown[],
  commandInputs: [] as unknown[],
  response: {} as { SecretString?: string; SecretBinary?: Uint8Array },
}));

const fatalExit = vi.hoisted(() => ({ calls: [] as { message: string; error: unknown }[] }));

// The factory runs when the module is first imported, so the counter records whether the SDK was loaded at all.
vi.mock('@aws-sdk/client-secrets-manager', () => {
  awsSdk.imports += 1;

  class GetSecretValueCommand {
    constructor(public readonly input: unknown) {
      awsSdk.commandInputs.push(input);
    }
  }

  class SecretsManagerClient {
    constructor(config: unknown) {
      awsSdk.clientConfigs.push(config);
    }

    async send() {
      return awsSdk.response;
    }
  }

  return { GetSecretValueCommand, SecretsManagerClient };
});

vi.mock('../../tracing/fatal-exit', () => ({
  reportFatalErrorAndExit: async (message: string, error: unknown) => {
    fatalExit.calls.push({ message, error });
  },
}));

let originalEnv: NodeJS.ProcessEnv;
let consoleLog: MockInstance;
let consoleError: MockInstance;

/** A fresh module graph per test, so the "already consumed" state never leaks between tests. */
async function loadModule() {
  return import('./index');
}

async function captureError(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }

  throw new Error('Expected the call to throw.');
}

/** Everything an error can carry into a log: message, stack, cause and own properties. */
function render(value: unknown): string {
  return typeof value === 'string' ? value : inspect(value, { depth: 10, showHidden: true });
}

function loggedText(spy: MockInstance): string {
  return spy.mock.calls.map((args) => args.map(render).join(' ')).join('\n');
}

function loggedLines(spy: MockInstance): string[] {
  return spy.mock.calls.map((args) => args.map(render).join(' '));
}

describe('SecretsManagerService', () => {
  beforeEach(() => {
    originalEnv = { ...process.env };

    for (const name of [...BOOT_VARIABLES, ...BUNDLE_KEYS]) {
      delete process.env[name];
    }

    awsSdk.imports = 0;
    awsSdk.clientConfigs = [];
    awsSdk.commandInputs = [];
    awsSdk.response = {};
    fatalExit.calls = [];

    vi.resetModules();
    consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  describe('provider selection', () => {
    it('uses the injected JSON when only NOVU_SECRETS_JSON is set', async () => {
      process.env[INJECTED] = '{}';
      const { SecretsManagerService } = await loadModule();

      expect(new SecretsManagerService().service.constructor.name).to.equal('InjectedJsonSecretsService');
    });

    it('uses the injected JSON without NOVU_ENTERPRISE', async () => {
      process.env[INJECTED] = '{}';
      process.env.NOVU_ENTERPRISE = 'false';
      const { SecretsManagerService } = await loadModule();

      expect(new SecretsManagerService().service.constructor.name).to.equal('InjectedJsonSecretsService');
    });

    it('prefers the injected JSON over SECRET_NAME', async () => {
      process.env[INJECTED] = '{}';
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      process.env.NOVU_REGION = 'us-east-1';
      const { SecretsManagerService } = await loadModule();

      expect(new SecretsManagerService().service.constructor.name).to.equal('InjectedJsonSecretsService');
    });

    it('does not require NOVU_REGION when the JSON is injected next to SECRET_NAME', async () => {
      process.env[INJECTED] = '{}';
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      const { SecretsManagerService } = await loadModule();

      expect(new SecretsManagerService().service.constructor.name).to.equal('InjectedJsonSecretsService');
    });

    it('uses AWS Secrets Manager for SECRET_NAME with NOVU_ENTERPRISE', async () => {
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      process.env.NOVU_REGION = 'us-east-1';
      const { SecretsManagerService } = await loadModule();

      expect(new SecretsManagerService().service.constructor.name).to.equal('AwsSecretsManagerService');
    });

    it('still throws for SECRET_NAME without NOVU_REGION', async () => {
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      const { SecretsManagerService } = await loadModule();

      expect(() => new SecretsManagerService()).to.throw('NOVU_REGION is missing');
    });

    it('ignores SECRET_NAME without NOVU_ENTERPRISE', async () => {
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_REGION = 'us-east-1';
      const { SecretsManagerService } = await loadModule();

      expect(new SecretsManagerService().service.constructor.name).to.equal('ProcessEnvSecretsService');
    });

    it('boots from process.env when neither variable is set', async () => {
      const { SecretsManagerService } = await loadModule();

      expect(new SecretsManagerService().service.constructor.name).to.equal('ProcessEnvSecretsService');
    });
  });

  describe('injected JSON', () => {
    it('expands the keys into process.env and keeps the boot log lines', async () => {
      process.env[INJECTED] = JSON.stringify({ SPEC_DB_URL: 'mongodb://db', SPEC_API_KEY: SENTINEL });
      process.env.NOVU_ENTERPRISE = 'true';
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await hydrateProcessEnvFromSecrets();

      expect(process.env.SPEC_DB_URL).to.equal('mongodb://db');
      expect(process.env.SPEC_API_KEY).to.equal(SENTINEL);
      expect(loggedLines(consoleLog)).to.deep.equal([
        '[SecretsManagerService] Booting up enterprise cloud version (secrets provider: InjectedJsonSecretsService).',
        '[SecretsManagerService] Hydrated process.env with 2 secret(s) via InjectedJsonSecretsService.',
      ]);
      expect(consoleError.mock.calls).to.have.length(0);
    });

    it('does not overwrite a key that is already set', async () => {
      process.env.SPEC_DB_URL = 'from-container';
      process.env[INJECTED] = JSON.stringify({ SPEC_DB_URL: 'from-bundle', SPEC_API_KEY: 'key' });
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await hydrateProcessEnvFromSecrets();

      expect(process.env.SPEC_DB_URL).to.equal('from-container');
      expect(process.env.SPEC_API_KEY).to.equal('key');
    });

    it('does not overwrite a key that is set to an empty string', async () => {
      process.env.SPEC_DB_URL = '';
      process.env[INJECTED] = JSON.stringify({ SPEC_DB_URL: 'from-bundle' });
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await hydrateProcessEnvFromSecrets();

      expect(process.env.SPEC_DB_URL).to.equal('');
    });

    it('deletes the raw variable on success', async () => {
      process.env[INJECTED] = JSON.stringify({ SPEC_DB_URL: 'mongodb://db' });
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await hydrateProcessEnvFromSecrets();

      expect(INJECTED in process.env).to.equal(false);
    });

    it('does not let the bundle put the raw variable back', async () => {
      process.env[INJECTED] = JSON.stringify({ [INJECTED]: '{"SPEC_API_KEY":"again"}', SPEC_DB_URL: 'mongodb://db' });
      const { InjectedJsonSecretsService } = await loadModule();

      const secrets = await new InjectedJsonSecretsService().loadSecrets();

      expect(secrets).to.deep.equal({ SPEC_DB_URL: 'mongodb://db' });
      expect(INJECTED in process.env).to.equal(false);
    });

    it('converts numbers, booleans, null and multi-line strings', async () => {
      const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQ\nIBADAN\n-----END PRIVATE KEY-----\n';
      process.env[INJECTED] = JSON.stringify({ SPEC_PORT: 3000, SPEC_FLAG: false, SPEC_NULL: null, SPEC_PEM: pem });
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await hydrateProcessEnvFromSecrets();

      expect(process.env.SPEC_PORT).to.equal('3000');
      expect(process.env.SPEC_FLAG).to.equal('false');
      expect(process.env.SPEC_NULL).to.equal('');
      expect(process.env.SPEC_PEM).to.equal(pem);
    });

    it('never imports the AWS SDK, even with SECRET_NAME set', async () => {
      process.env[INJECTED] = JSON.stringify({ SPEC_DB_URL: 'mongodb://db' });
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      process.env.NOVU_REGION = 'us-east-1';
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await hydrateProcessEnvFromSecrets();

      expect(awsSdk.imports).to.equal(0);
      expect(awsSdk.clientConfigs).to.have.length(0);
    });

    it('makes a second hydrate a no-op instead of fetching SECRET_NAME', async () => {
      process.env[INJECTED] = JSON.stringify({ SPEC_DB_URL: 'mongodb://db' });
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      process.env.NOVU_REGION = 'us-east-1';
      awsSdk.response = { SecretString: JSON.stringify({ SPEC_API_KEY: 'from-aws' }) };
      const { hydrateProcessEnvFromSecrets, SecretsManagerService } = await loadModule();

      const first = new SecretsManagerService();
      await first.hydrateProcessEnv();
      delete process.env.SPEC_DB_URL;

      await first.hydrateProcessEnv();
      await hydrateProcessEnvFromSecrets();

      expect(new SecretsManagerService().service.constructor.name).to.equal('InjectedJsonSecretsService');
      expect(process.env.SPEC_DB_URL).to.equal(undefined);
      expect(process.env.SPEC_API_KEY).to.equal(undefined);
      expect(awsSdk.imports).to.equal(0);
      expect(loggedLines(consoleLog).filter((line) => line.includes('Hydrated process.env'))).to.have.length(1);
    });

    it('throws on an empty value, deletes it and does not fall back', async () => {
      process.env[INJECTED] = '';
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      process.env.NOVU_REGION = 'us-east-1';
      awsSdk.response = { SecretString: JSON.stringify({ SPEC_API_KEY: 'from-aws' }) };
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      const error = await captureError(hydrateProcessEnvFromSecrets);

      expect(error.message).to.equal('NOVU_SECRETS_JSON is set but empty.');
      expect(INJECTED in process.env).to.equal(false);
      expect(process.env.SPEC_API_KEY).to.equal(undefined);
      expect(awsSdk.imports).to.equal(0);
    });

    it('keeps failing after a failed load instead of fetching SECRET_NAME', async () => {
      process.env[INJECTED] = '';
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      process.env.NOVU_REGION = 'us-east-1';
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await captureError(hydrateProcessEnvFromSecrets);
      const error = await captureError(hydrateProcessEnvFromSecrets);

      expect(error.message).to.equal('NOVU_SECRETS_JSON was already read by a load that failed in this process.');
      expect(awsSdk.imports).to.equal(0);
    });

    it('throws when the provider is used without the variable', async () => {
      const { InjectedJsonSecretsService } = await loadModule();

      const error = await captureError(() => new InjectedJsonSecretsService().loadSecrets());

      expect(error.message).to.equal('NOVU_SECRETS_JSON is not set.');
    });
  });

  describe('a bundle that cannot be used', () => {
    // Inputs whose bare `JSON.parse` error quotes the sentinel (checked below).
    const quotedByNode = [
      ['an unquoted value', `{"SPEC_API_KEY": ${SENTINEL}}`],
      ['a stray token after a value', `["${SENTINEL}", oops]`],
      ['plain text', SENTINEL],
    ];

    const malformed = [
      ...quotedByNode,
      ['a trailing token', `{"SPEC_API_KEY": "${SENTINEL}"} ${SENTINEL}`],
      ['a truncated document', `{"SPEC_API_KEY": "${SENTINEL}`],
    ];

    const notAnObject = [
      ['an array', JSON.stringify([SENTINEL])],
      ['a string', JSON.stringify(SENTINEL)],
      ['a number', '42'],
      ['a boolean', 'true'],
      ['null', 'null'],
    ];

    const cases = [
      ...malformed.map(([name, raw]) => [name, raw, 'NOVU_SECRETS_JSON is not valid JSON.']),
      ...notAnObject.map(([name, raw]) => [
        name,
        raw,
        'NOVU_SECRETS_JSON must be a JSON object of secret names to values.',
      ]),
    ];

    // Control: proves the sentinel would leak if the parse error were passed through.
    it.each(quotedByNode)('has an input (%s) that a bare JSON.parse error quotes', (_name, raw) => {
      expect(() => JSON.parse(raw)).to.throw(SyntaxError, SENTINEL);
    });

    it.each(cases)('fails for %s without leaking the input', async (_name, raw, message) => {
      process.env[INJECTED] = raw;
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      const error = await captureError(hydrateProcessEnvFromSecrets);

      expect(error.message).to.equal(message);
      expect(error.cause).to.equal(undefined);
      expect(render(error)).not.to.contain(SENTINEL);
      expect(String(error.stack)).not.to.contain(SENTINEL);
      expect(consoleError.mock.calls).to.have.length(1);
      expect(loggedText(consoleError)).not.to.contain(SENTINEL);
      expect(loggedText(consoleLog)).not.to.contain(SENTINEL);
      expect(INJECTED in process.env).to.equal(false);
      expect(awsSdk.imports).to.equal(0);
    });

    it.each(cases)('reports %s as a fatal boot error without the input', async (_name, raw, message) => {
      process.env[INJECTED] = raw;
      const { runWithHydratedSecrets } = await loadModule();
      const start = vi.fn(async () => {});

      await runWithHydratedSecrets(start);

      expect(start.mock.calls).to.have.length(0);
      expect(fatalExit.calls).to.have.length(1);
      expect((fatalExit.calls[0].error as Error).message).to.equal(message);
      expect(render(fatalExit.calls[0])).not.to.contain(SENTINEL);
    });
  });

  describe('AWS Secrets Manager', () => {
    beforeEach(() => {
      process.env.SECRET_NAME = 'prod/api';
      process.env.NOVU_ENTERPRISE = 'true';
      process.env.NOVU_REGION = 'us-east-1';
    });

    it('fetches the secret and applies the same value conversion', async () => {
      awsSdk.response = { SecretString: JSON.stringify({ SPEC_PORT: 3000, SPEC_NULL: null, SPEC_PEM: 'a\nb' }) };
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await hydrateProcessEnvFromSecrets();

      expect(awsSdk.imports).to.equal(1);
      expect(awsSdk.clientConfigs).to.deep.equal([{ region: 'us-east-1' }]);
      expect(awsSdk.commandInputs).to.deep.equal([{ SecretId: 'prod/api' }]);
      expect(process.env.SPEC_PORT).to.equal('3000');
      expect(process.env.SPEC_NULL).to.equal('');
      expect(process.env.SPEC_PEM).to.equal('a\nb');
      expect(loggedLines(consoleLog)).to.deep.equal([
        '[SecretsManagerService] Booting up enterprise cloud version (secrets provider: AwsSecretsManagerService).',
        '[SecretsManagerService] Hydrated process.env with 3 secret(s) via AwsSecretsManagerService.',
      ]);
    });

    it('reads a binary secret', async () => {
      awsSdk.response = { SecretBinary: new TextEncoder().encode(JSON.stringify({ SPEC_API_KEY: 'key' })) };
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      await hydrateProcessEnvFromSecrets();

      expect(process.env.SPEC_API_KEY).to.equal('key');
    });

    it('fails on a malformed secret without leaking it', async () => {
      awsSdk.response = { SecretString: `{"SPEC_API_KEY": ${SENTINEL}}` };
      const { hydrateProcessEnvFromSecrets } = await loadModule();

      const error = await captureError(hydrateProcessEnvFromSecrets);

      expect(error.message).to.equal('The AWS Secrets Manager secret is not valid JSON.');
      expect(render(error)).not.to.contain(SENTINEL);
      expect(loggedText(consoleError)).not.to.contain(SENTINEL);
    });
  });
});
