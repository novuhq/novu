import type { SesAuthMethod } from '@novu/shared';

export interface SESConfig {
  from: string;
  region: string;
  senderName: string;
  /** `smtp` sends through SES's SMTP interface with `user` and `password`; otherwise the IAM access key is used. */
  authMethod?: SesAuthMethod;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** SMTP username, for `authMethod: 'smtp'`. */
  user?: string;
  /** SMTP password, for `authMethod: 'smtp'`. */
  password?: string;
  /** SMTP endpoint, for `authMethod: 'smtp'`: SES's in `region` when empty, or a Mail Manager SMTP endpoint. */
  host?: string;
  configurationSetName?: string;
}
