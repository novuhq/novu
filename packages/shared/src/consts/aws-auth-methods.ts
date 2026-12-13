import { CredentialsKeyEnum } from '../types';

export const AWS_AUTH_METHODS = ['iamRole'] as const;

export type AwsAuthMethod = (typeof AWS_AUTH_METHODS)[number];

/** An IAM role ARN in any AWS partition, with or without a path: `arn:aws:iam::123456789012:role/Novu-SES`. */
export const AWS_ROLE_ARN_PATTERN = /^arn:(aws|aws-us-gov|aws-cn):iam::(\d{12}):role\/[\w+=,.@/-]{1,576}$/;

/** The 12-digit account a role ARN belongs to, or `undefined` for anything that isn't a role ARN. */
export function getAwsRoleAccountId(roleArn: string | undefined): string | undefined {
  return roleArn?.trim().match(AWS_ROLE_ARN_PATTERN)?.[2];
}

/** Credentials of the AWS (SES, SNS) authentication method that is not selected. */
export function getUnusedAwsAuthCredentialKeys(authMethod: string | undefined): CredentialsKeyEnum[] {
  return authMethod === 'iamRole'
    ? [CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.SecretKey]
    : [CredentialsKeyEnum.RoleArn];
}
