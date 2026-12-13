import { SNSClient } from '@aws-sdk/client-sns';
import { afterEach, expect, test, vi } from 'vitest';

import { AWS_ROLE_NOT_ASSUMED_MESSAGE, AwsRoleAssumeError } from '../../../utils/aws-role-credentials';
import { SNSSmsProvider } from './sns.provider';

afterEach(() => {
  vi.restoreAllMocks();
});

test('should trigger sns library correctly', async () => {
  const mockResponse = { MessageId: 'mock-message-id' };
  const spy = vi.spyOn(SNSClient.prototype, 'send').mockImplementation(async () => mockResponse);

  const mockConfig = {
    accessKeyId: 'TEST',
    secretAccessKey: 'TEST',
    region: 'test-1',
  };
  const provider = new SNSSmsProvider(mockConfig);

  const mockNovuMessage = {
    to: '0123456789',
    content: 'hello',
  };
  const response = await provider.sendMessage(mockNovuMessage);

  const publishInput = {
    input: {
      PhoneNumber: mockNovuMessage.to,
      Message: mockNovuMessage.content,
    },
  };

  expect(spy).toHaveBeenCalled();
  expect(spy).toHaveBeenCalledWith(expect.objectContaining(publishInput));
  expect(response.id).toBe(mockResponse.MessageId);
});

test('should trigger sns library correctly with _passthrough', async () => {
  const mockResponse = { MessageId: 'mock-message-id' };
  const spy = vi.spyOn(SNSClient.prototype, 'send').mockImplementation(async () => mockResponse);

  const mockConfig = {
    accessKeyId: 'TEST',
    secretAccessKey: 'TEST',
    region: 'test-1',
  };
  const provider = new SNSSmsProvider(mockConfig);

  const mockNovuMessage = {
    to: '0123456789',
    content: 'hello',
  };
  const response = await provider.sendMessage(mockNovuMessage, {
    _passthrough: {
      body: {
        PhoneNumber: '1123456789',
      },
    },
  });

  const publishInput = {
    PhoneNumber: '1123456789',
    Message: mockNovuMessage.content,
  };

  expect(spy).toHaveBeenCalled();
  expect(spy.mock.calls[0][0]?.input).toEqual(publishInput);
  expect(response.id).toBe(mockResponse.MessageId);
});

const CONFIG = { accessKeyId: 'TEST', secretAccessKey: 'TEST', region: 'test-1' };

function awsError(name: string, httpStatusCode = 403) {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode } });
}

/** Answers each SNS command by its class name; an Error is thrown, anything else is returned. */
function mockSns(answers: Record<string, unknown>) {
  return vi.spyOn(SNSClient.prototype, 'send').mockImplementation(async (command: any) => {
    const answer = answers[command.constructor.name];
    if (answer instanceof Error) throw answer;

    return answer;
  });
}

test('verifyCredentials is valid when AWS answers', async () => {
  mockSns({ GetSMSSandboxAccountStatusCommand: { IsInSandbox: true } });

  expect((await new SNSSmsProvider(CONFIG).verifyCredentials()).status).toBe('valid');
});

test('verifyCredentials is valid for a publish-only key, which AWS knows but denies the action', async () => {
  mockSns({ GetSMSSandboxAccountStatusCommand: awsError('AuthorizationErrorException') });

  expect((await new SNSSmsProvider(CONFIG).verifyCredentials()).status).toBe('valid');
});

test('verifyCredentials is invalid for a key or secret AWS rejects', async () => {
  mockSns({ GetSMSSandboxAccountStatusCommand: awsError('InvalidClientTokenId') });
  expect((await new SNSSmsProvider(CONFIG).verifyCredentials()).status).toBe('invalid');

  vi.restoreAllMocks();
  mockSns({ GetSMSSandboxAccountStatusCommand: awsError('SignatureDoesNotMatch') });
  expect((await new SNSSmsProvider(CONFIG).verifyCredentials()).status).toBe('invalid');
});

test('verifyCredentials is unreachable when AWS fails', async () => {
  mockSns({ GetSMSSandboxAccountStatusCommand: awsError('InternalErrorException', 500) });

  expect((await new SNSSmsProvider(CONFIG).verifyCredentials()).status).toBe('unreachable');
});

test('checkDestination reports a sandbox number that is not verified', async () => {
  mockSns({
    GetSMSSandboxAccountStatusCommand: { IsInSandbox: true },
    ListSMSSandboxPhoneNumbersCommand: {
      PhoneNumbers: [
        { PhoneNumber: '+14155550101', Status: 'Verified' },
        { PhoneNumber: '+14155550132', Status: 'Pending' },
      ],
    },
    CheckIfPhoneNumberIsOptedOutCommand: { isOptedOut: false },
  });

  expect(await new SNSSmsProvider(CONFIG).checkDestination('+14155550132')).toEqual({
    isInSandbox: true,
    isVerifiedInSandbox: false,
    isOptedOut: false,
  });
});

test('checkDestination finds a verified number on a later page', async () => {
  const spy = vi.spyOn(SNSClient.prototype, 'send').mockImplementation(async (command: any) => {
    const name = command.constructor.name;
    if (name === 'GetSMSSandboxAccountStatusCommand') return { IsInSandbox: true };
    if (name === 'CheckIfPhoneNumberIsOptedOutCommand') return { isOptedOut: false };

    return command.input.NextToken
      ? { PhoneNumbers: [{ PhoneNumber: '+14155550132', Status: 'Verified' }] }
      : { PhoneNumbers: [{ PhoneNumber: '+14155550101', Status: 'Verified' }], NextToken: 'page-2' };
  });

  const check = await new SNSSmsProvider(CONFIG).checkDestination('+14155550132');

  expect(check.isVerifiedInSandbox).toBe(true);
  expect(
    spy.mock.calls.filter(([command]) => command.constructor.name === 'ListSMSSandboxPhoneNumbersCommand')
  ).toHaveLength(2);
});

test('checkDestination skips the number list outside the sandbox and reports an opt-out', async () => {
  const spy = mockSns({
    GetSMSSandboxAccountStatusCommand: { IsInSandbox: false },
    CheckIfPhoneNumberIsOptedOutCommand: { isOptedOut: true },
  });

  expect(await new SNSSmsProvider(CONFIG).checkDestination('+14155550132')).toEqual({
    isInSandbox: false,
    isOptedOut: true,
  });
  expect(spy.mock.calls.some(([command]) => command.constructor.name === 'ListSMSSandboxPhoneNumbersCommand')).toBe(
    false
  );
});

test('checkDestination leaves out what a publish-only key may not ask', async () => {
  mockSns({
    GetSMSSandboxAccountStatusCommand: awsError('AuthorizationErrorException'),
    CheckIfPhoneNumberIsOptedOutCommand: awsError('AuthorizationErrorException'),
  });

  expect(await new SNSSmsProvider(CONFIG).checkDestination('+14155550132')).toEqual({});
});

test('checkDestination throws errors other than a denied action', async () => {
  mockSns({
    GetSMSSandboxAccountStatusCommand: awsError('InvalidClientTokenId'),
    CheckIfPhoneNumberIsOptedOutCommand: { isOptedOut: false },
  });

  await expect(new SNSSmsProvider(CONFIG).checkDestination('+14155550132')).rejects.toThrow('InvalidClientTokenId');
});

test('verifyCredentials is invalid, naming the trust policy, when AWS refuses the IAM role', async () => {
  mockSns({ GetSMSSandboxAccountStatusCommand: new AwsRoleAssumeError(AWS_ROLE_NOT_ASSUMED_MESSAGE, true, 403) });

  const response = await new SNSSmsProvider({
    roleArn: 'arn:aws:iam::123456789012:role/Novu-SNS',
    externalId: 'org_1',
    region: 'test-1',
  }).verifyCredentials();

  expect(response).toEqual({ status: 'invalid', message: AWS_ROLE_NOT_ASSUMED_MESSAGE });
});

test('verifyCredentials is unreachable when AWS could not be asked for the role session', async () => {
  mockSns({ GetSMSSandboxAccountStatusCommand: new AwsRoleAssumeError('unreachable', false) });

  const response = await new SNSSmsProvider({
    roleArn: 'arn:aws:iam::123456789012:role/Novu-SNS',
    externalId: 'org_1',
    region: 'test-1',
  }).verifyCredentials();

  expect(response.status).toBe('unreachable');
});
