import { CommunityOrganizationRepository, CommunityUserRepository } from '@novu/dal';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const DASHBOARD_PATHS = ['/v1/environments', '/v1/integrations', '/v2/workflows'];

describe('Novu links of a dashboard session #novu-v2', () => {
  const organizationRepository = new CommunityOrganizationRepository();
  const userRepository = new CommunityUserRepository();
  let session: UserSession;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  async function expectStatusEverywhere(status: number, headers: Record<string, string> = {}) {
    for (const path of DASHBOARD_PATHS) {
      const response = await session.testAgent.get(path).set(headers);

      expect(response.status, path).to.equal(status);
    }
  }

  it('signs in a member of the linked organization', async () => {
    await expectStatusEverywhere(200);
  });

  it('refuses a session of one Clerk organization that names the Novu organization of another', async () => {
    await session.updateEETokenClaims({ org_id: 'org_of_someone_else' });

    await expectStatusEverywhere(401);
  });

  it('refuses a session that names an organization linked to another Clerk organization', async () => {
    const other = await organizationRepository.create({ name: 'Other', externalId: `org_other_${Date.now()}` });
    await session.updateEETokenClaims({ externalOrgId: other._id });

    // Without an environment, only the organization link can refuse the session.
    await expectStatusEverywhere(401, { 'Novu-Environment-Id': '' });
    await organizationRepository.delete({ _id: other._id });
  });

  it('refuses a session that names a user linked to another Clerk user', async () => {
    const other = await userRepository.create({ externalId: `user_other_${Date.now()}` });
    await session.updateEETokenClaims({ externalId: other._id });

    await expectStatusEverywhere(401);
    await userRepository.delete({ _id: other._id });
  });

  it('refuses a session that names a user Novu does not have, when its Clerk user has one', async () => {
    await session.updateEETokenClaims({ externalId: CommunityUserRepository.createObjectId() });

    await expectStatusEverywhere(401);
  });
});
