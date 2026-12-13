import {
  CheckIfPhoneNumberIsOptedOutCommand,
  GetSMSSandboxAccountStatusCommand,
  ListSMSSandboxPhoneNumbersCommand,
  PublishCommand,
  PublishCommandInput,
  SNSClient,
} from '@aws-sdk/client-sns';
import { SmsProviderIdEnum } from '@novu/shared';
import {
  ChannelTypeEnum,
  ISendMessageSuccessResponse,
  ISmsOptions,
  ISmsProvider,
  IVerifyCredentialsResponse,
  VerifyCredentialsStatusEnum,
} from '@novu/stateless';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import {
  AWS_ROLE_NOT_ASSUMED_MESSAGE,
  awsRoleCredentials,
  isAwsRoleAssumeError,
} from '../../../utils/aws-role-credentials';
import { WithPassthrough } from '../../../utils/types';
import { classifyHttpStatus, verifyCredentialsWith } from '../../../utils/verify-credentials';
import { SNSConfig } from './sns.config';

/** AWS error names for an access key it doesn't know or a secret that doesn't match it. */
const SNS_REJECTED_CREDENTIAL_ERRORS = new Set([
  'InvalidClientTokenId',
  'UnrecognizedClientException',
  'SignatureDoesNotMatch',
  'InvalidSignatureException',
]);

/** AWS error names for a key it knows that isn't allowed the action, as a publish-only IAM policy leaves it. */
const SNS_ACCESS_DENIED_ERRORS = new Set([
  'AuthorizationError',
  'AuthorizationErrorException',
  'AccessDenied',
  'AccessDeniedException',
]);

function isAccessDenied(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;

  return !!name && SNS_ACCESS_DENIED_ERRORS.has(name);
}

/** All Novu does through SNS: a role session is held to these, whatever the role itself allows. */
const SNS_ROLE_SESSION_ACTIONS = [
  'sns:Publish',
  'sns:GetSMSSandboxAccountStatus',
  'sns:ListSMSSandboxPhoneNumbers',
  'sns:CheckIfPhoneNumberIsOptedOut',
];

/**
 * Reads the error of `GetSMSSandboxAccountStatus`. AWS authenticates the key before it checks permissions, so an
 * authorization error means the key is known and only lacks that action.
 */
function classifySnsVerification(_httpStatus: number | undefined, error: unknown): VerifyCredentialsStatusEnum {
  if (isAwsRoleAssumeError(error)) {
    return error.isAccessDenied ? VerifyCredentialsStatusEnum.INVALID : classifyHttpStatus(error.httpStatusCode);
  }

  const { name, $metadata } = (error ?? {}) as { name?: string; $metadata?: { httpStatusCode?: number } };

  if (name && SNS_REJECTED_CREDENTIAL_ERRORS.has(name)) return VerifyCredentialsStatusEnum.INVALID;
  if (isAccessDenied(error)) return VerifyCredentialsStatusEnum.VALID;

  return classifyHttpStatus($metadata?.httpStatusCode);
}

/**
 * What AWS says about texting one number, before a send. `Publish` succeeds in each of these cases and the text is
 * dropped afterwards, so they can't be read from a send. A field is left out when the key isn't allowed to ask.
 */
export type SnsDestinationCheck = {
  /** The account only texts numbers verified in its SMS sandbox. */
  isInSandbox?: boolean;
  /** Set while in the sandbox: whether the number is one of the verified ones. */
  isVerifiedInSandbox?: boolean;
  /** The number's owner replied STOP, or the like, to this account. */
  isOptedOut?: boolean;
};

export class SNSSmsProvider extends BaseProvider implements ISmsProvider {
  id = SmsProviderIdEnum.SNS;
  protected casing: CasingEnum = CasingEnum.PASCAL_CASE;
  channelType = ChannelTypeEnum.SMS as ChannelTypeEnum.SMS;
  private client: SNSClient;

  constructor(private readonly config: SNSConfig) {
    super();
    this.client = new SNSClient({
      region: this.config.region,
      credentials: this.config.roleArn
        ? awsRoleCredentials({
            roleArn: this.config.roleArn,
            externalId: this.config.externalId,
            region: this.config.region,
            allowedActions: SNS_ROLE_SESSION_ACTIONS,
            isFresh: this.config.isFreshRoleSession,
          })
        : {
            accessKeyId: this.config.accessKeyId,
            secretAccessKey: this.config.secretAccessKey,
          },
    });
  }

  async sendMessage(
    options: ISmsOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    const { to, content } = options;

    const publish = new PublishCommand(
      this.transform<PublishCommandInput>(bridgeProviderData, {
        PhoneNumber: to,
        Message: content,
      }).body
    );

    const snsResponse = await this.client.send(publish);

    return {
      id: snsResponse.MessageId,
      date: new Date().toISOString(),
    };
  }

  /** Reads the account's SMS sandbox status: a read-only call that never sends a text. */
  async verifyCredentials(): Promise<IVerifyCredentialsResponse> {
    let isRoleRefused = false;
    const response = await verifyCredentialsWith(
      () => this.client.send(new GetSMSSandboxAccountStatusCommand({})),
      (httpStatus, error) => {
        isRoleRefused = isAwsRoleAssumeError(error) && error.isAccessDenied;

        return classifySnsVerification(httpStatus, error);
      }
    );

    return isRoleRefused ? { ...response, message: AWS_ROLE_NOT_ASSUMED_MESSAGE } : response;
  }

  /**
   * Asks AWS whether a text to `to` (E.164) would be dropped after `Publish` accepts it. Read-only. Each answer the
   * key isn't allowed to ask for is left out; any other error is thrown.
   */
  async checkDestination(to: string): Promise<SnsDestinationCheck> {
    const [sandbox, isOptedOut] = await Promise.all([this.checkSandbox(to), this.checkOptedOut(to)]);

    return { ...sandbox, ...(isOptedOut === undefined ? {} : { isOptedOut }) };
  }

  private async checkSandbox(to: string): Promise<Pick<SnsDestinationCheck, 'isInSandbox' | 'isVerifiedInSandbox'>> {
    const status = await ifAllowed(() => this.client.send(new GetSMSSandboxAccountStatusCommand({})));
    if (!status) return {};
    if (!status.IsInSandbox) return { isInSandbox: false };

    const isVerifiedInSandbox = await ifAllowed(() => this.isVerifiedInSandbox(to));

    return isVerifiedInSandbox === undefined ? { isInSandbox: true } : { isInSandbox: true, isVerifiedInSandbox };
  }

  private async isVerifiedInSandbox(to: string): Promise<boolean> {
    let nextToken: string | undefined;

    do {
      const page = await this.client.send(new ListSMSSandboxPhoneNumbersCommand({ NextToken: nextToken }));
      const isListed = page.PhoneNumbers?.some((entry) => entry.PhoneNumber === to && entry.Status === 'Verified');
      if (isListed) return true;

      nextToken = page.NextToken;
    } while (nextToken);

    return false;
  }

  private async checkOptedOut(to: string): Promise<boolean | undefined> {
    const response = await ifAllowed(() =>
      this.client.send(new CheckIfPhoneNumberIsOptedOutCommand({ phoneNumber: to }))
    );

    return response?.isOptedOut;
  }
}

/** The answer, or `undefined` when the key isn't allowed to ask. */
async function ifAllowed<T>(request: () => Promise<T>): Promise<T | undefined> {
  try {
    return await request();
  } catch (error) {
    if (isAccessDenied(error)) return undefined;

    throw error;
  }
}
