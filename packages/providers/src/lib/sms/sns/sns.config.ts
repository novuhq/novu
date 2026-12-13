import { SNSClientConfig } from '@aws-sdk/client-sns';

export type SNSConfig = SNSClientConfig & {
  accessKeyId?: string;
  secretAccessKey?: string;
  region?: string;
  /**
   * With `externalId`, the IAM role Novu assumes in place of the access key. The external ID is the integration's
   * organization ID, set by Novu and never by the customer.
   */
  roleArn?: string;
  externalId?: string;
  /** Asks AWS for a new role session instead of a kept one. For checking credentials. */
  isFreshRoleSession?: boolean;
};
