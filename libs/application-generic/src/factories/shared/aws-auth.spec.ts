import { describe, expect, it } from 'vitest';
import { toAwsAuthConfig } from './aws-auth';

describe('toAwsAuthConfig', () => {
  it('uses the access key by default', () => {
    expect(
      toAwsAuthConfig({ apiKey: 'AKIA', secretKey: 'secret', roleArn: 'ignored' }, { organizationId: 'org' })
    ).toEqual({
      accessKeyId: 'AKIA',
      secretAccessKey: 'secret',
    });
  });

  it('uses the role with the organization as the external ID, never one from the credentials', () => {
    const credentials = { authMethod: 'iamRole', roleArn: 'arn:aws:iam::123456789012:role/Novu', externalId: 'forged' };

    expect(toAwsAuthConfig(credentials as any, { organizationId: 'org_1' })).toEqual({
      roleArn: 'arn:aws:iam::123456789012:role/Novu',
      externalId: 'org_1',
      isFreshRoleSession: undefined,
    });
  });
});
