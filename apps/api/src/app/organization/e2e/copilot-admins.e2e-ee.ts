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

    // The test server can't reach Clerk, so the member repositories get a fake Clerk. Like Clerk, it filters the
    // memberships by organization and role: this organization has an owner, an admin and a viewer.
    const clerkOrganizationId = session.organization.externalId;
    const memberships = [
      { organizationId: clerkOrganizationId, role: MemberRoleEnum.OWNER },
      { organizationId: clerkOrganizationId, role: MemberRoleEnum.ADMIN },
      { organizationId: clerkOrganizationId, role: MemberRoleEnum.VIEWER },
      { organizationId: 'org_another', role: MemberRoleEnum.ADMIN },
    ].map((membership, index) => ({
      ...membership,
      id: `orgmem_${index}`,
      publicUserData: { userId: `user_${index}` },
    }));
    const clerk = {
      organizations: {
        getOrganizationMembershipList: async ({
          organizationId,
          role,
        }: {
          organizationId: string;
          role?: string[];
        }) => {
          const data = memberships.filter(
            (membership) => membership.organizationId === organizationId && (!role || role.includes(membership.role))
          );

          return { data, totalCount: data.length };
        },
      },
    };

    const moduleRef: ModuleRef = testServer.getService(ModuleRef);
    for (const repository of new Set(moduleRef.get('MEMBER_REPOSITORY', { strict: false, each: true }))) {
      sinon.replace(repository, 'clerkClient', clerk);
    }
  });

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
