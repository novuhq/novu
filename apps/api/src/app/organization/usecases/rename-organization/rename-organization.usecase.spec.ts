import type { AuditLogService } from '@novu/application-generic';
import type { CommunityOrganizationRepository, OrganizationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { fakeAuditLogService } from '../../../audit-logs/e2e/audit-log.fake';
import { RenameOrganization } from './rename-organization.usecase';
import { RenameOrganizationCommand } from './rename-organization-command';

describe('RenameOrganization', () => {
  function setup(isRecording: boolean) {
    const organizationRepository = { renameOrganization: sinon.stub().resolves({ matched: 1, modified: 1 }) };
    const communityOrganizationRepository = {
      findOne: sinon.stub().resolves({ _id: 'org-1', name: 'Acme' }),
      update: sinon.stub().resolves({ matched: 1, modified: 1 }),
    };
    const { service, reports } = fakeAuditLogService({ isRecording });
    const usecase = new RenameOrganization(
      organizationRepository as unknown as OrganizationRepository,
      communityOrganizationRepository as unknown as CommunityOrganizationRepository,
      service as unknown as AuditLogService
    );

    return { usecase, organizationRepository, communityOrganizationRepository, reports };
  }

  it("records the rename once, with the old and the new name, and brings Novu's copy of the name up to date", async () => {
    const { usecase, organizationRepository, communityOrganizationRepository, reports } = setup(true);

    await usecase.execute(RenameOrganizationCommand.create({ id: 'org-1', userId: 'user-1', name: 'Acme Corp' }));

    expect(organizationRepository.renameOrganization.calledOnceWith('org-1', { name: 'Acme Corp' })).to.equal(true);
    expect(communityOrganizationRepository.findOne.firstCall.args).to.deep.equal([
      { _id: 'org-1' },
      'name',
      { readPreference: 'primary' },
    ]);
    expect(
      communityOrganizationRepository.update.calledOnceWith({ _id: 'org-1' }, { $set: { name: 'Acme Corp' } })
    ).to.equal(true);
    expect(reports).to.deep.equal([
      {
        organizationId: 'org-1',
        action: AuditActionEnum.ORGANIZATION_UPDATED,
        resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: 'org-1', name: 'Acme Corp' },
        before: { name: 'Acme' },
        after: { name: 'Acme Corp' },
      },
    ]);
  });

  it('reads nothing extra while audit logs are off, and still renames', async () => {
    const { usecase, organizationRepository, communityOrganizationRepository, reports } = setup(false);

    await usecase.execute(RenameOrganizationCommand.create({ id: 'org-1', userId: 'user-1', name: 'Acme Corp' }));

    expect(communityOrganizationRepository.findOne.called).to.equal(false);
    expect(communityOrganizationRepository.update.called).to.equal(false);
    expect(organizationRepository.renameOrganization.calledOnce).to.equal(true);
    expect(reports).to.deep.equal([]);
  });
});
