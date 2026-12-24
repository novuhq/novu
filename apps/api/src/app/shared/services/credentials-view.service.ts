import { BadRequestException, Injectable } from '@nestjs/common';
import { FeatureFlagsService } from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  ApiServiceLevelEnum,
  ChatProviderIdEnum,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
  MASKED_SECRET_FILL,
  maskSecret,
  PermissionsEnum,
  UserSessionData,
} from '@novu/shared';
import { isInternalAuthScheme } from '../utils/auth.utils';

export type CredentialsView = 'none' | 'masked' | 'full';

@Injectable()
export class CredentialsViewService {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private featureFlagsService: FeatureFlagsService
  ) {}

  /**
   * How this caller sees stored secrets: not at all, masked (`IS_INTEGRATION_CREDENTIALS_MASK_ENABLED` on), or in
   * full. Independent of which Integration Store the dashboard renders; a mask sent back on save is restored.
   */
  async getCredentialsView(user: UserSessionData): Promise<CredentialsView> {
    if (!(await this.canUserAccessCredentials(user))) {
      return 'none';
    }

    const isCredentialsMaskEnabled = await this.featureFlagsService.getFlag({
      organization: { _id: user.organizationId },
      user: { _id: user._id },
      key: FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED,
      defaultValue: false,
    });

    return isCredentialsMaskEnabled ? 'masked' : 'full';
  }

  /**
   * How this caller sees a subscriber's stored secrets (channel connection tokens, channel endpoint secrets). The
   * same as for integration credentials, except that an API key reads them back in full: the customer's own code
   * writes them and may read them back to use them.
   */
  async getSubscriberCredentialsView(user: UserSessionData): Promise<CredentialsView> {
    if (user.scheme === ApiAuthSchemeEnum.API_KEY) {
      return 'full';
    }

    return this.getCredentialsView(user);
  }

  private async canUserAccessCredentials(user: UserSessionData): Promise<boolean> {
    /*
     * API-key, keyless, OAuth, and internal (service) auth must never receive decrypted provider credentials,
     * regardless of RBAC state. API keys grant ALL_PERMISSIONS in `community.auth.service.ts`,
     * which would otherwise allow the RBAC path below to succeed and leak every stored
     * provider secret to any caller holding an environment API key or OAuth token.
     */
    if (
      user.scheme === ApiAuthSchemeEnum.API_KEY ||
      user.scheme === ApiAuthSchemeEnum.KEYLESS ||
      user.scheme === ApiAuthSchemeEnum.OAUTH2 ||
      isInternalAuthScheme(user.scheme)
    ) {
      return false;
    }

    const organization = await this.organizationRepository.findOne({
      _id: user.organizationId,
    });

    const [isRbacFlagEnabled, isRbacFeatureEnabled] = await Promise.all([
      this.featureFlagsService.getFlag({
        organization: { _id: user.organizationId },
        user: { _id: user._id },
        key: FeatureFlagsKeysEnum.IS_RBAC_ENABLED,
        defaultValue: false,
      }),
      getFeatureForTierAsBoolean(
        FeatureNameEnum.ACCOUNT_ROLE_BASED_ACCESS_CONTROL_BOOLEAN,
        organization?.apiServiceLevel || ApiServiceLevelEnum.FREE
      ),
    ]);

    const isRbacEnabled = isRbacFlagEnabled && isRbacFeatureEnabled;

    if (!isRbacEnabled) {
      return true;
    }

    return user.permissions.includes(PermissionsEnum.INTEGRATION_WRITE);
  }
}

/**
 * The view for one channel connection. A connection to the Novu-managed demo Slack app holds Novu's own token, which
 * no caller gets.
 */
export function viewForConnection(view: CredentialsView, providerId: string): CredentialsView {
  return providerId === ChatProviderIdEnum.Novu ? 'none' : view;
}

/**
 * A secret string as the caller sees it: in full, masked to its first and last characters, or as the fill alone.
 * An empty value stays empty, and the result is always a string.
 */
export function presentSecret(view: CredentialsView, value: string): string {
  if (value === '' || view === 'full') {
    return value;
  }

  return view === 'masked' ? maskSecret(value) : MASKED_SECRET_FILL;
}

/** A mask only ever stands for a stored secret, so a write that still holds one after restoring is rejected. */
export function assertNoMaskedSecrets(maskedKeys: string[]): void {
  if (maskedKeys.length > 0) {
    throw new BadRequestException(
      `Masked values can't be saved: ${maskedKeys.join(', ')}. Send the full secret instead.`
    );
  }
}

/** A stored secret only goes where it went before, so a mask sent next to a new url is rejected too. */
export function assertNoMasksForNewUrl(maskedKeys: string[]): void {
  if (maskedKeys.length > 0) {
    const keys =
      maskedKeys.length > 1 ? `${maskedKeys.slice(0, -1).join(', ')} and ${maskedKeys.at(-1)}` : maskedKeys[0];

    throw new BadRequestException(`The url changed, so send ${keys} in full.`);
  }
}
