import { createHmac } from 'node:crypto';
import { verifyNovuSignature } from '@novu/bridge-signature';
import { GetActionEnum, HttpHeaderKeysEnum, PostActionEnum } from '@novu/framework/internal';
import { EnvironmentTypeEnum, ResourceOriginEnum } from '@novu/shared';
import { encryptApiKey } from '../../encryption';
import { HttpClientError, HttpClientErrorType } from '../../services/http-client';
import { clearAcceptedSigningKeys } from '../../utils/bridge-signing-keys';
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
 * `v1`, configured with `bridgeKey`, over the body it parsed.
 */
function bridgeOnKey(bridgeKey: string) {
  return vi.fn(async (options: { headers: Record<string, string>; body?: string }) => {
    const parsedBody = options.body === undefined ? {} : JSON.parse(options.body);
    if (!firstSignatureMatches(options.headers[HttpHeaderKeysEnum.NOVU_SIGNATURE], bridgeKey, parsedBody)) {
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

describe('ExecuteFrameworkRequest novu-signature', () => {
  interface SentRequest {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
  }

  beforeEach(() => {
    clearAcceptedSigningKeys();
  });

  async function send(overrides: Record<string, unknown>): Promise<SentRequest> {
    const request = vi.fn(async (_options: SentRequest) => ({ body: { workflows: [] } }));
    const { usecase, command } = setup(request, ['original-key']);

    await usecase.execute({ ...command, ...overrides } as never);

    return request.mock.calls[0][0];
  }

  function received(sent: SentRequest, url = sent.url, method = sent.method) {
    return { method, url: new URL(url), body: sent.body };
  }

  function verify(sent: SentRequest, request: ReturnType<typeof received>) {
    return verifyNovuSignature({
      header: sent.headers[HttpHeaderKeysEnum.NOVU_SIGNATURE],
      secretKeys: ['original-key'],
      request,
      requireV2: true,
    });
  }

  it('signs a POST execute so it verifies as sent and not as another action, workflow or step', async () => {
    const sent = await send({ searchParams: { workflowId: 'welcome', stepId: 'email', jobId: 'job-1' } });
    const withParam = (name: string, value: string) => {
      const url = new URL(sent.url);
      url.searchParams.set(name, value);

      return received(sent, url.toString());
    };

    expect(await verify(sent, received(sent))).toEqual({ ok: true, version: 'v2' });
    expect(await verify(sent, withParam('action', PostActionEnum.PREVIEW))).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verify(sent, withParam('workflowId', 'password-reset'))).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verify(sent, withParam('jobId', 'job-2'))).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verify(sent, received(sent, sent.url, 'GET'))).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('signs a GET discover with no body, so it does not verify as another GET action', async () => {
    const sent = await send({ action: GetActionEnum.DISCOVER, event: undefined });
    const asHealthCheck = new URL(sent.url);
    asHealthCheck.searchParams.set('action', GetActionEnum.HEALTH_CHECK);

    expect(sent.method).toBe('GET');
    expect(sent.body).toBeUndefined();
    expect(await verify(sent, received(sent))).toEqual({ ok: true, version: 'v2' });
    expect(await verify(sent, received(sent, asHealthCheck.toString()))).toEqual({ ok: false, reason: 'mismatch' });
  });
});
