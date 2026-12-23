import { Test } from '@nestjs/testing';
import { FeatureFlagsService } from '@novu/application-generic';
import { CommunityOrganizationRepository, OrganizationEntity } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  ApiServiceLevelEnum,
  ChatProviderIdEnum,
  FeatureFlagsKeysEnum,
  MASKED_SECRET_FILL,
  maskSecret,
  PermissionsEnum,
  UserSessionData,
} from '@novu/shared';
import { expect } from 'chai';
import {
  assertNoMasksForNewUrl,
  CredentialsViewService,
  presentSecret,
  viewForConnection,
} from './credentials-view.service';

describe('CredentialsViewService', () => {
  let service: CredentialsViewService;
  let flags: Partial<Record<FeatureFlagsKeysEnum, boolean>>;
  let organization: Partial<OrganizationEntity> | null;

  beforeEach(async () => {
    flags = {};
    organization = { _id: 'org-123', apiServiceLevel: ApiServiceLevelEnum.BUSINESS };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CredentialsViewService,
        {
          provide: CommunityOrganizationRepository,
          useValue: { findOne: async () => organization },
        },
        {
          provide: FeatureFlagsService,
          useValue: {
            getFlag: async ({ key, defaultValue }: { key: FeatureFlagsKeysEnum; defaultValue: boolean }) =>
              flags[key] ?? defaultValue,
          },
        },
      ],
    }).compile();

    service = moduleRef.get(CredentialsViewService);
  });

  function userWith(scheme: ApiAuthSchemeEnum, permissions: PermissionsEnum[] = []): UserSessionData {
    return {
      _id: 'user-123',
      organizationId: 'org-123',
      environmentId: 'env-123',
      scheme,
      permissions,
    } as unknown as UserSessionData;
  }

  describe('getCredentialsView', () => {
    it('gives no credentials to API key, keyless, OAuth and internal callers', async () => {
      for (const scheme of [
        ApiAuthSchemeEnum.API_KEY,
        ApiAuthSchemeEnum.KEYLESS,
        ApiAuthSchemeEnum.OAUTH2,
        ApiAuthSchemeEnum.INTERNAL,
      ]) {
        expect(await service.getCredentialsView(userWith(scheme)), scheme).to.equal('none');
      }
    });

    it('follows the integration credentials mask flag for a session member', async () => {
      const member = userWith(ApiAuthSchemeEnum.BEARER);

      expect(await service.getCredentialsView(member)).to.equal('full');

      flags[FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED] = true;
      expect(await service.getCredentialsView(member)).to.equal('masked');
    });

    it('gives no credentials to a session member without integration write access under RBAC', async () => {
      flags[FeatureFlagsKeysEnum.IS_RBAC_ENABLED] = true;

      expect(
        await service.getCredentialsView(userWith(ApiAuthSchemeEnum.BEARER, [PermissionsEnum.INTEGRATION_READ]))
      ).to.equal('none');
      expect(
        await service.getCredentialsView(userWith(ApiAuthSchemeEnum.BEARER, [PermissionsEnum.INTEGRATION_WRITE]))
      ).to.equal('full');
    });

    it('ignores RBAC on a plan without it', async () => {
      flags[FeatureFlagsKeysEnum.IS_RBAC_ENABLED] = true;
      organization = { _id: 'org-123', apiServiceLevel: ApiServiceLevelEnum.FREE };

      expect(
        await service.getCredentialsView(userWith(ApiAuthSchemeEnum.BEARER, [PermissionsEnum.INTEGRATION_READ]))
      ).to.equal('full');
    });
  });

  describe('getSubscriberCredentialsView', () => {
    it('gives API key callers full credentials, whatever the integration credentials mask flag', async () => {
      const apiKey = userWith(ApiAuthSchemeEnum.API_KEY);

      expect(await service.getSubscriberCredentialsView(apiKey)).to.equal('full');

      flags[FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED] = true;
      expect(await service.getSubscriberCredentialsView(apiKey)).to.equal('full');
    });

    it('gives no credentials to keyless, OAuth and internal callers', async () => {
      for (const scheme of [ApiAuthSchemeEnum.KEYLESS, ApiAuthSchemeEnum.OAUTH2, ApiAuthSchemeEnum.INTERNAL]) {
        expect(await service.getSubscriberCredentialsView(userWith(scheme)), scheme).to.equal('none');
      }
    });

    it('gives a session member the integration credentials view', async () => {
      const member = userWith(ApiAuthSchemeEnum.BEARER);

      expect(await service.getSubscriberCredentialsView(member)).to.equal('full');

      flags[FeatureFlagsKeysEnum.IS_INTEGRATION_CREDENTIALS_MASK_ENABLED] = true;
      expect(await service.getSubscriberCredentialsView(member)).to.equal('masked');

      flags[FeatureFlagsKeysEnum.IS_RBAC_ENABLED] = true;
      expect(await service.getSubscriberCredentialsView(member)).to.equal('none');
    });
  });
});

describe('presentSecret', () => {
  const secret = 'xoxb-1234567890-abcdef';

  it('returns the value in full, masked, or as the fill alone', () => {
    expect(presentSecret('full', secret)).to.equal(secret);
    expect(presentSecret('masked', secret)).to.equal(maskSecret(secret));
    expect(presentSecret('none', secret)).to.equal(MASKED_SECRET_FILL);
  });

  it('keeps an empty value empty in every view', () => {
    for (const view of ['full', 'masked', 'none'] as const) {
      expect(presentSecret(view, ''), view).to.equal('');
    }
  });
});

describe('viewForConnection', () => {
  it("gives no caller the token of a connection to Novu's own demo Slack app", () => {
    for (const view of ['full', 'masked', 'none'] as const) {
      expect(viewForConnection(view, ChatProviderIdEnum.Novu), view).to.equal('none');
    }
  });

  it("keeps the caller's view for any other provider", () => {
    expect(viewForConnection('full', ChatProviderIdEnum.Slack)).to.equal('full');
    expect(viewForConnection('masked', ChatProviderIdEnum.Slack)).to.equal('masked');
  });
});

describe('assertNoMasksForNewUrl', () => {
  it('names every secret that has to be sent again in full', () => {
    expect(() => assertNoMasksForNewUrl(['authToken'])).to.throw('The url changed, so send authToken in full.');
    expect(() => assertNoMasksForNewUrl(['headers.Authorization', 'headers.X-Api-Key', 'headers.X-Trace'])).to.throw(
      'The url changed, so send headers.Authorization, headers.X-Api-Key and headers.X-Trace in full.'
    );
  });

  it('lets a save through when no mask was sent next to a new url', () => {
    expect(() => assertNoMasksForNewUrl([])).not.to.throw();
  });
});
