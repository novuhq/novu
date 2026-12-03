import type { AuditLogService } from '@novu/application-generic';
import type { CommunityOrganizationRepository, OrganizationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { fakeAuditLogService } from '../../../audit-logs/e2e/audit-log.fake';
import { RenameOrganization } from './rename-organization.usecase';
import { RenameOrganizationCommand } from './rename-organization-command';

describe('RenameOrganization', () => {
  const savedEnv = {
    NOVU_ENTERPRISE: process.env.NOVU_ENTERPRISE,
    CI_EE_TEST: process.env.CI_EE_TEST,
    EE_AUTH_PROVIDER: process.env.EE_AUTH_PROVIDER,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  /** Cloud signs people in with Clerk, which keeps the organization's name; elsewhere Novu keeps it. */
  function useClerk(isClerk: boolean) {
    delete process.env.CI_EE_TEST;
    delete process.env.EE_AUTH_PROVIDER;
    process.env.NOVU_ENTERPRISE = isClerk ? 'true' : 'false';
  }

  function setup(isRecording: boolean) {
    const organizationRepository = {
      renameOrganization: sinon.stub().resolves({ matched: 1, modified: 1 }),
      findById: sinon.stub().resolves({ _id: 'org-1', name: 'Acme in Clerk' }),
    };
    const communityOrganizationRepository = { findOne: sinon.stub().resolves({ _id: 'org-1', name: 'Acme' }) };
    const { service, reports } = fakeAuditLogService({ isRecording });
    const usecase = new RenameOrganization(
      organizationRepository as unknown as OrganizationRepository,
      communityOrganizationRepository as unknown as CommunityOrganizationRepository,
      service as unknown as AuditLogService
    );

    return { usecase, organizationRepository, communityOrganizationRepository, reports };
  }

  function renamed(previousName: string) {
    return {
      organizationId: 'org-1',
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: 'org-1', name: 'Acme Corp' },
      before: { name: previousName },
      after: { name: 'Acme Corp' },
    };
  }

  it("records the rename once, with the old name read from Novu's primary database", async () => {
    useClerk(false);
    const { usecase, organizationRepository, communityOrganizationRepository, reports } = setup(true);

    await usecase.execute(RenameOrganizationCommand.create({ id: 'org-1', userId: 'user-1', name: 'Acme Corp' }));

    expect(organizationRepository.renameOrganization.calledOnceWith('org-1', { name: 'Acme Corp' })).to.equal(true);
    expect(communityOrganizationRepository.findOne.firstCall.args).to.deep.equal([
      { _id: 'org-1' },
      'name',
      { readPreference: 'primary' },
    ]);
    expect(reports).to.deep.equal([renamed('Acme')]);
  });

  it("on Cloud, records the rename with the name Clerk has, not Novu's copy, which catches up later", async () => {
    useClerk(true);
    const { usecase, organizationRepository, communityOrganizationRepository, reports } = setup(true);

    await usecase.execute(RenameOrganizationCommand.create({ id: 'org-1', userId: 'user-1', name: 'Acme Corp' }));

    expect(organizationRepository.findById.calledOnceWith('org-1')).to.equal(true);
    expect(communityOrganizationRepository.findOne.called).to.equal(false);
    expect(reports).to.deep.equal([renamed('Acme in Clerk')]);
  });

  it('reads nothing extra while audit logs are off, and still renames', async () => {
    useClerk(true);
    const { usecase, organizationRepository, communityOrganizationRepository, reports } = setup(false);

    await usecase.execute(RenameOrganizationCommand.create({ id: 'org-1', userId: 'user-1', name: 'Acme Corp' }));

    expect(organizationRepository.findById.called).to.equal(false);
    expect(communityOrganizationRepository.findOne.called).to.equal(false);
    expect(organizationRepository.renameOrganization.calledOnce).to.equal(true);
    expect(reports).to.deep.equal([]);
  });
});
