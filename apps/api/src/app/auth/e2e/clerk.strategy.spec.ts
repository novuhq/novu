import { UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { encodeBase62, HttpRequestHeaderKeysEnum, PinoLogger } from '@novu/application-generic';
import { CommunityOrganizationRepository, CommunityUserRepository, EnvironmentRepository } from '@novu/dal';
import { ALL_PERMISSIONS, ApiAuthSchemeEnum, MemberRoleEnum, UserSessionData } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';

describe('ClerkStrategy', () => {
  let eeAuth: any;

  try {
    eeAuth = require('@novu/ee-auth');
  } catch (error) {
    return;
  }

  const { ClerkStrategy, LinkEntitiesService, ClerkJwtPayload } = eeAuth;

  let strategy: typeof ClerkStrategy;
  let mockEnvironmentRepository: { findOne: sinon.SinonStub };
  let mockLinkEntitiesService: { linkInternalExternalEntities: sinon.SinonStub };
  let mockOrganizationRepository: { findOne: sinon.SinonStub };
  let mockUserRepository: { findOne: sinon.SinonStub };

  const NOVU_ORGANIZATION_ID = '6650a0000000000000000002';
  const NOVU_USER_ID = '6650a0000000000000000001';

  const mockRequest = {
    headers: {
      [HttpRequestHeaderKeysEnum.NOVU_ENVIRONMENT_ID.toLowerCase()]: 'env-123',
    },
  };

  const mockPayload: Partial<typeof ClerkJwtPayload> = {
    _id: 'clerk-user-123',
    org_id: 'clerk-org-123',
    firstName: 'John',
    lastName: 'Doe',
    profilePicture: 'https://example.com/profile.png',
    email: 'john@example.com',
    org_role: MemberRoleEnum.OWNER,
    org_permissions: ALL_PERMISSIONS,
    externalId: undefined,
    externalOrgId: undefined,
  };

  beforeEach(async () => {
    mockEnvironmentRepository = {
      findOne: sinon.stub().resolves({ _id: 'env-123' }),
    };

    mockLinkEntitiesService = {
      linkInternalExternalEntities: sinon.stub().resolves({
        internalUserId: 'internal-user-123',
        internalOrgId: 'internal-org-123',
      }),
    };

    mockOrganizationRepository = { findOne: sinon.stub().resolves(null) };
    mockUserRepository = { findOne: sinon.stub().resolves(null) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ClerkStrategy,
        { provide: EnvironmentRepository, useValue: mockEnvironmentRepository },
        { provide: LinkEntitiesService, useValue: mockLinkEntitiesService },
        { provide: CommunityOrganizationRepository, useValue: mockOrganizationRepository },
        { provide: CommunityUserRepository, useValue: mockUserRepository },
        { provide: PinoLogger, useValue: { setContext: sinon.stub(), warn: sinon.stub() } },
      ],
    }).compile();

    strategy = moduleRef.get<typeof ClerkStrategy>(ClerkStrategy);
  });

  describe('validate', () => {
    it('should transform Clerk payload into valid user session', async () => {
      const result: UserSessionData = await strategy.validate(mockRequest, mockPayload);

      expect(result).to.deep.include({
        _id: 'internal-user-123',
        firstName: 'John',
        lastName: 'Doe',
        email: 'john@example.com',
        organizationId: 'internal-org-123',
        roles: [MemberRoleEnum.OWNER],
        permissions: ALL_PERMISSIONS,
        environmentId: 'env-123',
        scheme: ApiAuthSchemeEnum.BEARER,
      });
    });

    it('should call linkInternalExternalEntities with correct parameters', async () => {
      await strategy.validate(mockRequest, mockPayload);

      expect(mockLinkEntitiesService.linkInternalExternalEntities.calledOnceWith(mockRequest, mockPayload)).to.be.true;
    });

    it('should verify environment access', async () => {
      await strategy.validate(mockRequest, mockPayload);

      expect(
        mockEnvironmentRepository.findOne.calledOnceWith(
          {
            _id: 'env-123',
            _organizationId: 'internal-org-123',
          },
          '_id'
        )
      ).to.be.true;
    });

    it('should decode dashboard environment slugs from the header before lookup', async () => {
      const internalEnvironmentId = '6650a0000000000000000004';
      const environmentSlug = `production_env_${encodeBase62(internalEnvironmentId)}`;

      mockRequest.headers[HttpRequestHeaderKeysEnum.NOVU_ENVIRONMENT_ID.toLowerCase()] = environmentSlug;
      mockEnvironmentRepository.findOne.resetHistory();
      mockEnvironmentRepository.findOne.resolves({ _id: internalEnvironmentId });

      await strategy.validate(mockRequest, mockPayload);

      expect(
        mockEnvironmentRepository.findOne.calledOnceWith(
          {
            _id: internalEnvironmentId,
            _organizationId: 'internal-org-123',
          },
          '_id'
        )
      ).to.be.true;
    });

    it('should throw UnauthorizedException when environment is not found', async () => {
      mockEnvironmentRepository.findOne.resolves(null);

      try {
        await strategy.validate(mockRequest, mockPayload);
        expect.fail('Should have thrown an error');
      } catch (err) {
        expect(err).to.be.instanceOf(UnauthorizedException);
        expect(err.message).to.equal('Cannot find environment');
      }
    });

    async function expectRejected(claims: Partial<typeof ClerkJwtPayload>) {
      const error = await strategy.validate(mockRequest, { ...mockPayload, ...claims }).catch((caught) => caught);

      expect(error).to.be.instanceOf(UnauthorizedException);
      expect(mockLinkEntitiesService.linkInternalExternalEntities.called).to.equal(false);
    }

    it('accepts an organization and a user that Novu links to the same Clerk ones', async () => {
      mockOrganizationRepository.findOne.resolves({ _id: NOVU_ORGANIZATION_ID });
      mockUserRepository.findOne.resolves({ _id: NOVU_USER_ID, externalId: mockPayload._id });

      await strategy.validate(mockRequest, {
        ...mockPayload,
        externalOrgId: NOVU_ORGANIZATION_ID,
        externalId: NOVU_USER_ID,
      });

      expect(mockOrganizationRepository.findOne.firstCall.args[0]).to.deep.equal({
        _id: NOVU_ORGANIZATION_ID,
        externalId: mockPayload.org_id,
      });
      expect(mockUserRepository.findOne.calledOnce, 'one user lookup for a linked user').to.equal(true);
    });

    it('rejects an organization that Novu does not link to the Clerk one', async () => {
      await expectRejected({ externalOrgId: NOVU_ORGANIZATION_ID });
    });

    it('rejects a user that Novu links to another Clerk user', async () => {
      mockUserRepository.findOne.resolves({ _id: NOVU_USER_ID, externalId: 'clerk-user-other' });

      await expectRejected({ externalId: NOVU_USER_ID });
    });

    it('accepts a user that is not in this region yet', async () => {
      const session = await strategy.validate(mockRequest, { ...mockPayload, externalId: NOVU_USER_ID });

      expect(session._id).to.equal('internal-user-123');
      expect(mockLinkEntitiesService.linkInternalExternalEntities.firstCall.args[1].externalId).to.equal(NOVU_USER_ID);
    });

    it('replaces an unknown user id with the Novu user this region has for the Clerk user', async () => {
      const localUserId = '6650a0000000000000000003';
      mockUserRepository.findOne.withArgs({ externalId: mockPayload._id }).resolves({ _id: localUserId });

      await strategy.validate(mockRequest, { ...mockPayload, externalId: NOVU_USER_ID });

      expect(mockLinkEntitiesService.linkInternalExternalEntities.firstCall.args[1].externalId).to.equal(localUserId);
    });

    it('rejects malformed Novu ids without a database lookup', async () => {
      await expectRejected({ externalOrgId: 'not-an-id' });
      await expectRejected({ externalId: 'not-an-id' });

      expect(mockOrganizationRepository.findOne.called).to.equal(false);
      expect(mockUserRepository.findOne.called).to.equal(false);
    });
  });
});
