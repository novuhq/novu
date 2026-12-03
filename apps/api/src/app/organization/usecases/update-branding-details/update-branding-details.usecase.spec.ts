import type { AuditLogService } from '@novu/application-generic';
import type { CommunityOrganizationRepository, OrganizationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { fakeAuditLogService } from '../../../audit-logs/e2e/audit-log.fake';
import { UpdateBrandingDetailsCommand } from './update-branding-details.command';
import { UpdateBrandingDetails } from './update-branding-details.usecase';

describe('UpdateBrandingDetails', () => {
  const command = () =>
    UpdateBrandingDetailsCommand.create({
      id: 'org-1',
      userId: 'user-1',
      color: '#ffffff',
      logo: 'https://acme.com/logo.png',
      fontColor: '#111111',
      contentBackground: '#fafafa',
    });

  function setup(isRecording: boolean) {
    const organizationRepository = { updateBrandingDetails: sinon.stub().resolves({ matched: 1, modified: 1 }) };
    const communityOrganizationRepository = {
      findOne: sinon.stub().resolves({ _id: 'org-1', name: 'Acme', branding: { color: '#000000' } }),
    };
    const { service, reports } = fakeAuditLogService({ isRecording });
    const usecase = new UpdateBrandingDetails(
      organizationRepository as unknown as OrganizationRepository,
      communityOrganizationRepository as unknown as CommunityOrganizationRepository,
      service as unknown as AuditLogService
    );

    return { usecase, organizationRepository, communityOrganizationRepository, reports };
  }

  it('records the branding change once, with the branding before and after', async () => {
    const { usecase, communityOrganizationRepository, reports } = setup(true);

    await usecase.execute(command());

    expect(communityOrganizationRepository.findOne.firstCall.args).to.deep.equal([
      { _id: 'org-1' },
      'name branding',
      { readPreference: 'primary' },
    ]);
    expect(reports).to.have.length(1);
    expect(reports[0]).to.deep.include({
      organizationId: 'org-1',
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: 'org-1', name: 'Acme' },
      before: { branding: { color: '#000000' } },
    });
    expect(reports[0].after).to.nested.include({
      'branding.color': '#ffffff',
      'branding.logo': 'https://acme.com/logo.png',
    });
  });

  it('reads nothing extra while audit logs are off, and still updates the branding', async () => {
    const { usecase, organizationRepository, communityOrganizationRepository, reports } = setup(false);

    await usecase.execute(command());

    expect(communityOrganizationRepository.findOne.called).to.equal(false);
    expect(organizationRepository.updateBrandingDetails.calledOnce).to.equal(true);
    expect(reports).to.deep.equal([]);
  });
});
