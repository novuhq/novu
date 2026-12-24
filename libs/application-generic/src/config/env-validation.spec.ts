import { cleanEnv } from 'envalid';
import type { EnvService, EnvVarDefinition } from './env';
import { createThrowingEnvReporter } from './env-reporter';
import { buildBootValidators } from './env-validation';

const schema = {
  TEST_BOOT_REQUIRED: { boot: { api: 'required' }, description: 'Required by the api.' },
  TEST_BOOT_URL: { format: 'url', boot: { api: 'checked', ws: 'required' }, description: 'URL.' },
  TEST_BOOT_FLAG: { type: 'boolean', boot: { api: 'checked' }, description: 'Boolean.' },
  TEST_BOOT_PORT: {
    format: 'port',
    boot: { api: { when: 'standalone-redis', required: true } },
    description: 'Required port with standalone Redis, ignored otherwise.',
  },
} satisfies Record<string, EnvVarDefinition>;

const VALID = { TEST_BOOT_REQUIRED: 'set', TEST_BOOT_PORT: '6379' };

function validate(values: Record<string, string | undefined>, service: EnvService = 'api') {
  cleanEnv({ ...VALID, ...values }, buildBootValidators(service, schema), {
    reporter: createThrowingEnvReporter(service),
  });
}

describe('buildBootValidators', () => {
  beforeEach(() => {
    vi.stubEnv('IS_IN_MEMORY_CLUSTER_MODE_ENABLED', 'false');
    vi.stubEnv('IN_MEMORY_CLUSTER_MODE_ENABLED', 'false');
    vi.stubEnv('QUEUE_BACKEND', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('should pass when every required variable is set and every checked one is unset or valid', () => {
    expect(() => validate({})).not.toThrow();
    expect(() => validate({ TEST_BOOT_URL: 'https://novu.co', TEST_BOOT_FLAG: 'true' })).not.toThrow();
  });

  it('should name every missing or invalid variable at once, never the value', () => {
    const run = () => validate({ TEST_BOOT_REQUIRED: undefined, TEST_BOOT_URL: 'secret-value' });

    expect(run).toThrow(
      /^Invalid api environment:\n {2}TEST_BOOT_REQUIRED: missing \(required\)\n {2}TEST_BOOT_URL: invalid value$/
    );
  });

  it("should apply only the service's own rules", () => {
    expect(() => validate({ TEST_BOOT_REQUIRED: undefined, TEST_BOOT_URL: 'https://novu.co' }, 'ws')).not.toThrow();
    expect(() => validate({}, 'ws')).toThrow('TEST_BOOT_URL: missing (required)');
  });

  it('should ignore a conditional variable while its condition does not apply', () => {
    expect(() => validate({ TEST_BOOT_PORT: undefined })).toThrow('TEST_BOOT_PORT: missing (required)');
    expect(() => validate({ TEST_BOOT_PORT: 'abc' })).toThrow('TEST_BOOT_PORT: invalid value');

    vi.stubEnv('IS_IN_MEMORY_CLUSTER_MODE_ENABLED', 'true');
    vi.stubEnv('QUEUE_BACKEND', 'sqs');
    expect(() => validate({ TEST_BOOT_PORT: undefined })).not.toThrow();
    expect(() => validate({ TEST_BOOT_PORT: 'abc' })).not.toThrow();
  });
});
