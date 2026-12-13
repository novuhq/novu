import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const assume = vi.fn();
const fromTemporaryCredentials = vi.fn((_options: unknown) => assume);

vi.mock('@aws-sdk/credential-providers', () => ({
  fromTemporaryCredentials: (options: unknown) => fromTemporaryCredentials(options),
}));

import { awsRoleCredentials, clearAwsRoleCredentialsCache, isAwsRoleAssumeError } from './aws-role-credentials';

const ROLE = {
  roleArn: 'arn:aws:iam::123456789012:role/Novu-SNS',
  externalId: 'org_1',
  region: 'us-east-1',
  allowedActions: ['sns:Publish'],
};

function session(expiresInMs = 60 * 60 * 1000) {
  return {
    accessKeyId: 'ASIA',
    secretAccessKey: 's',
    sessionToken: 't',
    expiration: new Date(Date.now() + expiresInMs),
  };
}

beforeEach(() => {
  assume.mockReset();
  fromTemporaryCredentials.mockClear();
  clearAwsRoleCredentialsCache();
  vi.stubEnv('NOVU_AWS_ACCOUNT_ID', '999999999999');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test('asks AWS for nothing until the credentials are needed', () => {
  awsRoleCredentials(ROLE);

  expect(fromTemporaryCredentials).not.toHaveBeenCalled();
});

test('assumes the role with the external ID, for an hour, held to the allowed actions', async () => {
  assume.mockResolvedValue(session());

  await awsRoleCredentials(ROLE)();

  const { params, clientConfig } = fromTemporaryCredentials.mock.calls[0][0] as any;
  expect(params.RoleArn).toBe(ROLE.roleArn);
  expect(params.ExternalId).toBe('org_1');
  expect(params.DurationSeconds).toBe(3600);
  expect(JSON.parse(params.Policy).Statement[0].Action).toEqual(['sns:Publish']);
  expect(clientConfig).toEqual({ region: 'us-east-1' });
});

test('reuses one session across providers, and shares a request in flight', async () => {
  assume.mockResolvedValue(session());

  await Promise.all([awsRoleCredentials(ROLE)(), awsRoleCredentials(ROLE)()]);
  await awsRoleCredentials(ROLE)();

  expect(assume).toHaveBeenCalledTimes(1);
});

test('keeps organizations apart: the same role with another external ID is another session', async () => {
  assume.mockResolvedValue(session());

  await awsRoleCredentials(ROLE)();
  await awsRoleCredentials({ ...ROLE, externalId: 'org_2' })();

  expect(assume).toHaveBeenCalledTimes(2);
});

test('replaces a session in its last five minutes', async () => {
  assume.mockResolvedValue(session(4 * 60 * 1000));

  await awsRoleCredentials(ROLE)();
  await awsRoleCredentials(ROLE)();

  expect(assume).toHaveBeenCalledTimes(2);
});

test('asks again when fresh, and after a failure', async () => {
  assume.mockResolvedValue(session());
  await awsRoleCredentials(ROLE)();
  await awsRoleCredentials({ ...ROLE, isFresh: true })();
  expect(assume).toHaveBeenCalledTimes(2);

  clearAwsRoleCredentialsCache();
  assume.mockReset();
  assume.mockRejectedValueOnce(Object.assign(new Error('nope'), { name: 'AccessDenied' }));
  assume.mockResolvedValue(session());

  await expect(awsRoleCredentials(ROLE)()).rejects.toThrow('couldn’t assume the IAM role');
  await awsRoleCredentials(ROLE)();
  expect(assume).toHaveBeenCalledTimes(2);
});

test('reports a refusal as access denied, without AWS’s own words', async () => {
  assume.mockRejectedValue(
    Object.assign(new Error('User: arn:aws:sts::999999999999:assumed-role/novu-worker is not authorized'), {
      name: 'AccessDenied',
      $metadata: { httpStatusCode: 403 },
    })
  );

  const error = await awsRoleCredentials(ROLE)().catch((caught) => caught);

  expect(isAwsRoleAssumeError(error)).toBe(true);
  expect(error.isAccessDenied).toBe(true);
  expect(error.message).not.toContain('novu-worker');
});

test('refuses a role in Novu’s own account, a malformed ARN and a missing external ID, without calling AWS', async () => {
  await expect(awsRoleCredentials({ ...ROLE, roleArn: 'arn:aws:iam::999999999999:role/internal' })()).rejects.toThrow(
    'your own AWS account'
  );
  await expect(awsRoleCredentials({ ...ROLE, roleArn: 'arn:aws:iam::123:user/x' })()).rejects.toThrow('role ARN');
  await expect(awsRoleCredentials({ ...ROLE, externalId: '' })()).rejects.toThrow('no organization');

  expect(fromTemporaryCredentials).not.toHaveBeenCalled();
});

test('refuses every role where Novu has no AWS account of its own configured', async () => {
  vi.stubEnv('NOVU_AWS_ACCOUNT_ID', '');

  await expect(awsRoleCredentials(ROLE)()).rejects.toThrow('isn’t available on this installation');
  expect(fromTemporaryCredentials).not.toHaveBeenCalled();
});
