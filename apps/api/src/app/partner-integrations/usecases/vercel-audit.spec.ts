import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import { vercelProjectLinksReport } from './vercel-audit';

describe('vercelProjectLinksReport', () => {
  const environments = [
    { _id: 'env-dev', name: 'Development' },
    { _id: 'env-prod', name: 'Production' },
  ];
  const projectNames = new Map([
    ['prj_web', 'web'],
    ['prj_docs', 'docs'],
    ['prj_api', 'api'],
  ]);

  it('names the projects a save linked and unlinked, and the environments whose keys they get', () => {
    const report = vercelProjectLinksReport({
      configurationId: 'icfg_1',
      previousProjectIds: ['prj_web', 'prj_docs'],
      projectIds: ['prj_docs', 'prj_api'],
      projectNames,
      environments,
    });

    expect(report).to.deep.equal({
      action: AuditActionEnum.VERCEL_PROJECTS_LINKED,
      resource: { type: AuditResourceTypeEnum.VERCEL_INTEGRATION, id: 'icfg_1', name: 'Vercel' },
      environmentIds: ['env-dev', 'env-prod'],
      details: {
        linkedProjects: [{ id: 'prj_api', name: 'api' }],
        unlinkedProjects: [{ id: 'prj_web', name: 'web' }],
        environments: { 'env-dev': 'Development', 'env-prod': 'Production' },
      },
    });
  });

  it('keeps a project Vercel gave no name by its id', () => {
    const report = vercelProjectLinksReport({
      configurationId: 'icfg_1',
      previousProjectIds: [],
      projectIds: ['prj_gone'],
      projectNames,
      environments,
    });

    expect(report?.details?.linkedProjects).to.deep.equal([{ id: 'prj_gone' }]);
  });

  it('records nothing for a save that links the same projects again', () => {
    const report = vercelProjectLinksReport({
      configurationId: 'icfg_1',
      previousProjectIds: ['prj_web', 'prj_docs'],
      projectIds: ['prj_docs', 'prj_web'],
      projectNames,
      environments,
    });

    expect(report).to.equal(undefined);
  });

  it('reads a save that leaves the organization out as unlinking every project and disconnecting', () => {
    const report = vercelProjectLinksReport({
      configurationId: 'icfg_1',
      previousProjectIds: ['prj_web'],
      projectIds: undefined,
      projectNames,
      environments: [],
    });

    expect(report).to.deep.equal({
      action: AuditActionEnum.VERCEL_PROJECTS_LINKED,
      resource: { type: AuditResourceTypeEnum.VERCEL_INTEGRATION, id: 'icfg_1', name: 'Vercel' },
      details: { unlinkedProjects: [{ id: 'prj_web', name: 'web' }], disconnected: true },
    });
  });

  it('records a disconnect even when no projects were linked', () => {
    const report = vercelProjectLinksReport({
      configurationId: 'icfg_1',
      previousProjectIds: [],
      projectIds: undefined,
      projectNames,
      environments: [],
    });

    expect(report?.details).to.deep.equal({ disconnected: true });
  });
});
