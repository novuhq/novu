import { ModuleRef } from '@nestjs/core';
import { CommunityOrganizationRepository } from '@novu/dal';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const CLERK_ORG_ID = 'org_linked_elsewhere';
const LINKED_NOVU_ORG_ID = '6650a0000000000000000009';

describe('Organization link on the first dashboard request #novu-v2', () => {
  const communityOrganizationRepository = new CommunityOrganizationRepository();
  let session: UserSession;
  let updateOrganizationMetadata: sinon.SinonStub;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();

    updateOrganizationMetadata = sinon.stub().rejects(new Error('The link must not change'));
    const clerk = {
      organizations: {
        getOrganization: sinon.stub().resolves({
          id: CLERK_ORG_ID,
          name: 'Linked elsewhere',
          publicMetadata: { externalOrgId: LINKED_NOVU_ORG_ID },
        }),
        updateOrganizationMetadata,
      },
    };

    // The test server can't reach Clerk, so every organization repository gets a fake Clerk.
    const moduleRef: ModuleRef = testServer.getService(ModuleRef);
    for (const repository of new Set(moduleRef.get('ORGANIZATION_REPOSITORY', { strict: false, each: true }))) {
      sinon.replace(repository, 'clerkClient', clerk);
    }
  });

  afterEach(() => {
    sinon.restore();
  });

  it('refuses an organization that Clerk already links, without a new organization or a changed link', async () => {
    await session.updateEETokenClaims({ org_id: CLERK_ORG_ID, externalOrgId: undefined });
    const organizationsBefore = await communityOrganizationRepository.count({});

    const { body } = await session.testAgent.get('/v1/environments').expect(403);

    expect(body.message).to.equal('This organization is already linked and is not available here.');
    expect(await communityOrganizationRepository.count({})).to.equal(organizationsBefore);
    expect(updateOrganizationMetadata.called).to.equal(false);
  });
});
