import { createAppEnv } from './app-env';
import { createEnv, type EnvVarDefinition } from './env';
import { envSchema } from './env.schema';

const schema = {
  TEST_ENV_STRING: { description: 'Plain string.' },
  TEST_ENV_STRING_DEFAULT: { default: 'fallback', description: 'String with a default.' },
  TEST_ENV_BOOLEAN: { type: 'boolean', description: 'Boolean.' },
  TEST_ENV_BOOLEAN_ON: { type: 'boolean', default: true, description: 'Boolean that is on by default.' },
  TEST_ENV_OLD_FLAG: { type: 'boolean', deprecated: 'Use TEST_ENV_FLAG instead.', description: 'Old name.' },
  TEST_ENV_FLAG: { type: 'boolean', replaces: 'TEST_ENV_OLD_FLAG', description: 'New name.' },
  TEST_ENV_OLD_URL: { deprecated: 'Use TEST_ENV_URL instead.', description: 'Old name.' },
  TEST_ENV_URL: { replaces: 'TEST_ENV_OLD_URL', description: 'New name.' },
} satisfies Record<string, EnvVarDefinition>;

const testEnv = createEnv(schema);

describe('env', () => {
  afterEach(() => {
    for (const name of Object.keys(schema)) {
      delete process.env[name];
    }
    vi.restoreAllMocks();
  });

  it('should type each variable from its definition', () => {
    expectTypeOf(testEnv.TEST_ENV_STRING).toEqualTypeOf<string | undefined>();
    expectTypeOf(testEnv.TEST_ENV_STRING_DEFAULT).toEqualTypeOf<string>();
    expectTypeOf(testEnv.TEST_ENV_BOOLEAN).toEqualTypeOf<boolean>();
    // @ts-expect-error undeclared variables do not compile
    expect(testEnv.TEST_ENV_UNDECLARED).toBeUndefined();
  });

  it('should return strings as-is, and read unset or empty as the default when there is one', () => {
    expect(testEnv.TEST_ENV_STRING).toBeUndefined();
    expect(testEnv.TEST_ENV_STRING_DEFAULT).toBe('fallback');

    process.env.TEST_ENV_STRING = '';
    process.env.TEST_ENV_STRING_DEFAULT = '';
    expect(testEnv.TEST_ENV_STRING).toBe('');
    expect(testEnv.TEST_ENV_STRING_DEFAULT).toBe('fallback');

    process.env.TEST_ENV_STRING = 'value';
    process.env.TEST_ENV_STRING_DEFAULT = 'value';
    expect(testEnv.TEST_ENV_STRING).toBe('value');
    expect(testEnv.TEST_ENV_STRING_DEFAULT).toBe('value');
  });

  it('should read booleans as true only for "true" and false only for "false"', () => {
    expect(testEnv.TEST_ENV_BOOLEAN).toBe(false);
    expect(testEnv.TEST_ENV_BOOLEAN_ON).toBe(true);

    process.env.TEST_ENV_BOOLEAN = 'true';
    process.env.TEST_ENV_BOOLEAN_ON = 'false';
    expect(testEnv.TEST_ENV_BOOLEAN).toBe(true);
    expect(testEnv.TEST_ENV_BOOLEAN_ON).toBe(false);

    process.env.TEST_ENV_BOOLEAN = 'yes';
    process.env.TEST_ENV_BOOLEAN_ON = 'no';
    expect(testEnv.TEST_ENV_BOOLEAN).toBe(false);
    expect(testEnv.TEST_ENV_BOOLEAN_ON).toBe(true);
  });

  it('should leave deprecated variables out of env, so new code cannot read them', () => {
    process.env.TEST_ENV_OLD_URL = 'https://old.example';

    // @ts-expect-error a deprecated variable has no env.X
    expect(testEnv.TEST_ENV_OLD_URL).toBeUndefined();
  });

  it('should read the old name while the new one is unset or empty', () => {
    process.env.TEST_ENV_OLD_URL = 'https://old.example';
    expect(testEnv.TEST_ENV_URL).toBe('https://old.example');

    process.env.TEST_ENV_URL = '';
    expect(testEnv.TEST_ENV_URL).toBe('https://old.example');

    process.env.TEST_ENV_URL = 'https://new.example';
    expect(testEnv.TEST_ENV_URL).toBe('https://new.example');
  });

  it('should read a renamed boolean as true when either name is "true"', () => {
    process.env.TEST_ENV_OLD_FLAG = 'true';
    expect(testEnv.TEST_ENV_FLAG).toBe(true);

    // A committed env file can set the new name to false under a deployment that sets only the old one.
    process.env.TEST_ENV_FLAG = 'false';
    expect(testEnv.TEST_ENV_FLAG).toBe(true);

    process.env.TEST_ENV_OLD_FLAG = 'false';
    expect(testEnv.TEST_ENV_FLAG).toBe(false);
  });

  it('should log deprecated variables that are still set, without their value', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { warnDeprecatedEnv } = createAppEnv('api', schema);
    const warnings = () => warn.mock.calls.map(([message]) => message).filter((m) => m.includes('TEST_ENV_'));

    warnDeprecatedEnv();
    expect(warnings()).toEqual([]);

    process.env.TEST_ENV_OLD_URL = 'secret-value';
    warnDeprecatedEnv();
    expect(warnings()).toEqual(['[Env] TEST_ENV_OLD_URL is deprecated and still set. Use TEST_ENV_URL instead.']);
  });

  it('should only replace shared variables that are declared as deprecated', () => {
    const definitions: Record<string, EnvVarDefinition> = envSchema;

    for (const { replaces } of Object.values(definitions)) {
      if (replaces) {
        expect(definitions[replaces]?.deprecated, replaces).toBeTruthy();
      }
    }
  });
});
