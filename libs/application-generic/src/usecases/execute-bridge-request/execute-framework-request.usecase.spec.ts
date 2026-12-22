import { createHmac } from 'node:crypto';
import { GetActionEnum, HttpHeaderKeysEnum, PostActionEnum } from '@novu/framework/internal';
import { EnvironmentTypeEnum, ResourceOriginEnum } from '@novu/shared';
import { encryptApiKey } from '../../encryption';
import { HttpClientError, HttpClientErrorType } from '../../services/http-client';
import { clearAcceptedSigningKeys } from '../../utils/bridge-signing-keys';
import { BridgeRequestError, isCustomerCausedBridgeError } from './bridge-request.error';
import { ExecuteFrameworkRequest } from './execute-framework-request.usecase';

const BRIDGE_URL = 'https://bridge.example.com/api/novu';

function signatureMismatch(): HttpClientError {
  return new HttpClientError({
    type: HttpClientErrorType.HTTP_ERROR,
    message: 'Response code 401 (Unauthorized)',
    statusCode: 401,
    responseBody: { code: 'SignatureMismatchError', message: 'Signature does not match', data: {} },
  });
}

function firstSignatureMatches(header: string, secretKey: string, event: unknown): boolean {
  const parts = header.split(',');
  const timestamp = parts.find((part) => part.startsWith('t='))?.slice(2);
  const firstV1 = parts.find((part) => part.startsWith('v1='))?.slice(3);
  const expected = createHmac('sha256', secretKey)
    .update(`${timestamp}.${JSON.stringify(event)}`)
    .digest('hex');

  return firstV1 === expected;
}

/**
 * Simulates a bridge on an older `@novu/framework` that checks only the first
 * `v1`, configured with `bridgeKey`.
 */
function bridgeOnKey(bridgeKey: string) {
  return vi.fn(async (options: { headers: Record<string, string>; body: unknown }) => {
    if (!firstSignatureMatches(options.headers[HttpHeaderKeysEnum.NOVU_SIGNATURE], bridgeKey, options.body ?? {})) {
      throw signatureMismatch();
    }

    return { body: { outputs: {}, providers: {}, options: {}, metadata: {} } };
  });
}

function setup(
  request: ReturnType<typeof vi.fn>,
  keys: string[] = ['original-key', 'rotated-key'],
  environmentOverrides: Record<string, unknown> = {}
) {
  const environment = {
    _id: 'env_1',
    name: 'Production',
    type: EnvironmentTypeEnum.PROD,
    ...environmentOverrides,
    bridge: { url: BRIDGE_URL },
    apiKeys: keys.map((key) => ({ key: encryptApiKey(key) })),
  };
  const logger = { setContext: vi.fn(), debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const usecase = new ExecuteFrameworkRequest({} as never, {} as never, logger as never, { request } as never);

  const command = {
    environmentId: 'env_1',
    environment,
    action: PostActionEnum.EXECUTE,
    workflowOrigin: ResourceOriginEnum.EXTERNAL,
    event: { workflowId: 'welcome', stepId: 'email', payload: {} },
    retriesLimit: 0,
  };

  return { usecase, command, logger };
}

describe('ExecuteFrameworkRequest signing during a key rotation', () => {
  beforeEach(() => {
    clearAcceptedSigningKeys();
  });

  it('sends one request when the bridge accepts the first signature', async () => {
    const request = bridgeOnKey('original-key');
    const { usecase, command } = setup(request);

    await usecase.execute(command as never);

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('resends once with the other key first when an older bridge moved to the new key', async () => {
    const request = bridgeOnKey('rotated-key');
    const { usecase, command } = setup(request);

    await expect(usecase.execute(command as never)).resolves.toBeDefined();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('remembers the accepted key so later requests succeed on the first try', async () => {
    const request = bridgeOnKey('rotated-key');
    const { usecase, command } = setup(request);

    await usecase.execute(command as never);
    request.mockClear();
    await usecase.execute(command as never);

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not resend for an environment with a single key', async () => {
    const request = bridgeOnKey('some-other-key');
    const { usecase, command } = setup(request, ['only-key']);

    await expect(usecase.execute(command as never)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('stops after every key was tried first once', async () => {
    const request = bridgeOnKey('unknown-key');
    const { usecase, command } = setup(request);

    await expect(usecase.execute(command as never)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not resend for other 401 errors', async () => {
    const request = vi.fn().mockRejectedValue(
      new HttpClientError({
        type: HttpClientErrorType.HTTP_ERROR,
        message: 'Response code 401 (Unauthorized)',
        statusCode: 401,
        responseBody: { code: 'SignatureExpiredError', message: 'expired', data: {} },
      })
    );
    const { usecase, command } = setup(request);

    await expect(usecase.execute(command as never)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('resends GET actions the same way', async () => {
    const request = bridgeOnKey('rotated-key');
    const { usecase, command } = setup(request);

    await usecase.execute({ ...command, action: GetActionEnum.HEALTH_CHECK, event: undefined } as never);

    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('ExecuteFrameworkRequest TLS certificate verification', () => {
  beforeEach(() => {
    clearAcceptedSigningKeys();
  });

  async function rejectUnauthorizedFor(environmentOverrides: Record<string, unknown>) {
    const request = bridgeOnKey('original-key');
    const { usecase, command } = setup(request, ['original-key'], environmentOverrides);

    await usecase.execute(command as never);

    const [options] = request.mock.calls[0] as unknown as [{ rejectUnauthorized?: boolean }];

    return options.rejectUnauthorized;
  }

  it('verifies certificates for a production-type environment named Production', async () => {
    expect(await rejectUnauthorizedFor({ name: 'Production', type: EnvironmentTypeEnum.PROD })).toBe(true);
  });

  it('verifies certificates for a production-type environment with any other name', async () => {
    expect(await rejectUnauthorizedFor({ name: 'Staging', type: EnvironmentTypeEnum.PROD })).toBe(true);
  });

  it('verifies certificates when the environment has no type', async () => {
    expect(await rejectUnauthorizedFor({ name: 'Legacy', type: undefined })).toBe(true);
  });

  it('does not verify certificates for a development-type environment', async () => {
    expect(await rejectUnauthorizedFor({ name: 'Development', type: EnvironmentTypeEnum.DEV })).toBe(false);
  });

  it('ignores a dev-type environment renamed to Production', async () => {
    expect(await rejectUnauthorizedFor({ name: 'Production', type: EnvironmentTypeEnum.DEV })).toBe(false);
  });
});

describe('ExecuteFrameworkRequest customer-caused failures', () => {
  const { EXTERNAL, NOVU_CLOUD } = ResourceOriginEnum;
  const timeout = () => new HttpClientError({ type: HttpClientErrorType.TIMEOUT, message: 'timed out' });
  const network = (networkCode?: string) =>
    new HttpClientError({ type: HttpClientErrorType.NETWORK_ERROR, message: 'network', networkCode });
  const http = (statusCode: number, code?: string) =>
    new HttpClientError({
      type: HttpClientErrorType.HTTP_ERROR,
      message: `Response code ${statusCode}`,
      statusCode,
      responseBody: code ? { code, message: 'rejected', data: {} } : {},
    });

  beforeEach(() => {
    clearAcceptedSigningKeys();
    vi.stubEnv('API_INTERNAL_ORIGIN', 'https://api.example.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function fail(error: unknown, workflowOrigin: ResourceOriginEnum) {
    const { usecase, command, logger } = setup(vi.fn().mockRejectedValue(error), ['original-key']);
    const thrown = await usecase.execute({ ...command, workflowOrigin } as never).catch((caught) => caught);

    return { thrown, logger };
  }

  it.each([
    ['an invalid payload on a customer bridge', http(400, 'ExecutionEventPayloadInvalidError'), EXTERNAL, true],
    ['invalid controls on a Novu-hosted bridge', http(400, 'ExecutionStateControlInvalidError'), NOVU_CLOUD, true],
    ['an invalid step result', http(400, 'ExecutionStateResultInvalidError'), EXTERNAL, false],
    ['a customer bridge timeout', timeout(), EXTERNAL, true],
    ['a Novu-hosted bridge timeout', timeout(), NOVU_CLOUD, false],
    ['a customer bridge 503', http(503), EXTERNAL, true],
    ['a Novu-hosted bridge 503', http(503), NOVU_CLOUD, false],
    ['a Novu-hosted signature mismatch', http(401, 'SignatureMismatchError'), NOVU_CLOUD, false],
    ['a Novu-hosted step failure', http(502, 'StepExecutionFailedError'), NOVU_CLOUD, false],
    ['a refused customer connection', network('ECONNREFUSED'), EXTERNAL, true],
    ['exhausted local ports', network('EADDRINUSE'), EXTERNAL, false],
    ['an unknown network error', network(), EXTERNAL, false],
    ['a non-HTTP error', new Error('boom'), EXTERNAL, false],
  ])('classifies %s', async (_name, error, origin, expected) => {
    const { thrown } = await fail(error, origin);

    expect(thrown).toBeInstanceOf(BridgeRequestError);
    expect(isCustomerCausedBridgeError(thrown)).toBe(expected);
    expect(thrown.getResponse()).not.toHaveProperty('isCustomerCaused');
  });

  it('logs a customer bridge timeout as a warning and a Novu-hosted one as an error', async () => {
    const customer = await fail(timeout(), EXTERNAL);
    const hosted = await fail(timeout(), NOVU_CLOUD);

    expect(customer.logger.warn).toHaveBeenCalledTimes(1);
    expect(customer.logger.error).not.toHaveBeenCalled();
    expect(hosted.logger.error).toHaveBeenCalledTimes(1);
  });
});
