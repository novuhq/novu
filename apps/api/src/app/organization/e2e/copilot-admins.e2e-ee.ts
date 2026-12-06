import { ModuleRef } from '@nestjs/core';
import { ApiServiceLevelEnum, MemberRoleEnum, PermissionsEnum } from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';

describe('Admins who can turn Copilot on - /organizations/settings/copilot/admins #novu-v2', () => {
  let session: UserSession;
  let previousRbac: string | undefined;

  before(() => {
    previousRbac = process.env.IS_RBAC_ENABLED;
    (process.env as Record<string, string>).IS_RBAC_ENABLED = 'true';
  });

  after(() => {
    if (previousRbac === undefined) {
      delete process.env.IS_RBAC_ENABLED;
    } else {
      process.env.IS_RBAC_ENABLED = previousRbac;
    }
  });

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);

    // The test server can't reach Clerk, so the member repositories get a fake Clerk that knows only this
    // organization's owner and admin.
    const clerkOrganizationId = session.organization.externalId;
    const clerk = {
      organizations: {
        getOrganizationMembershipList: sinon.stub().callsFake(async ({ organizationId }) => {
          const data =
            organizationId === clerkOrganizationId
              ? [membership('owner', MemberRoleEnum.OWNER), membership('admin', MemberRoleEnum.ADMIN)]
              : [];

          return { data, totalCount: data.length };
        }),
      },
    };

    const moduleRef: ModuleRef = testServer.getService(ModuleRef);
    for (const repository of new Set(moduleRef.get('MEMBER_REPOSITORY', { strict: false, each: true }))) {
      sinon.replace(
        // biome-ignore lint/plugin: the repository keeps its Clerk client private, so the test swaps it in place
        repository as unknown as { clerkClient: unknown },
        'clerkClient',
        clerk
      );
    }
  });

  function membership(userId: string, role: MemberRoleEnum) {
    return { id: `orgmem_${userId}`, role, publicUserData: { userId: `user_${userId}` } };
  }

  it('counts the organization’s owners and admins', async () => {
    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot/admins').expect(200);

    expect(body.data).to.deep.equal({ count: 2 });
  });

  it('answers a member who cannot change the Copilot settings', async () => {
    await session.updateEETokenClaims({ org_permissions: [PermissionsEnum.WORKFLOW_READ] });
    await session.testAgent.patch('/v1/organizations/settings/copilot').send({ dashboardEnabled: true }).expect(403);

    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot/admins').expect(200);

    expect(body.data).to.deep.equal({ count: 2 });
  });
});
