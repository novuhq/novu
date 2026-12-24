import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import { vercelProjectLinksReports } from './vercel-audit';

describe('vercelProjectLinksReports', () => {
  const environments = [
    { _id: 'env-dev', name: 'Development' },
    { _id: 'env-prod', name: 'Production' },
  ];
  const projectNames = new Map([
    ['prj_web', 'web'],
    ['prj_docs', 'docs'],
    ['prj_api', 'api'],
  ]);

  const vercel = { type: AuditResourceTypeEnum.VERCEL_INTEGRATION, id: 'icfg_1', name: 'Vercel' };
  const environmentNames = { 'env-dev': 'Development', 'env-prod': 'Production' };

  it('records a link and an unlink in one save as one report each, under the environments whose keys they get', () => {
    const reports = vercelProjectLinksReports({
      configurationId: 'icfg_1',
      previousProjectIds: ['prj_web', 'prj_docs'],
      projectIds: ['prj_docs', 'prj_api'],
      projectNames,
      environments,
    });

    expect(reports).to.deep.equal([
      {
        action: AuditActionEnum.VERCEL_PROJECTS_UNLINKED,
        resource: vercel,
        environmentIds: ['env-dev', 'env-prod'],
        details: { unlinkedProjects: [{ id: 'prj_web', name: 'web' }], environments: environmentNames },
      },
      {
        action: AuditActionEnum.VERCEL_PROJECTS_LINKED,
        resource: vercel,
        environmentIds: ['env-dev', 'env-prod'],
        details: { linkedProjects: [{ id: 'prj_api', name: 'api' }], environments: environmentNames },
      },
    ]);
  });

  it('records just a link for a save that links, and just an unlink for one that unlinks', () => {
    const linkOnly = vercelProjectLinksReports({
      configurationId: 'icfg_1',
      previousProjectIds: ['prj_web'],
      projectIds: ['prj_web', 'prj_docs'],
      projectNames,
      environments,
    });
    const unlinkOnly = vercelProjectLinksReports({
      configurationId: 'icfg_1',
      previousProjectIds: ['prj_web', 'prj_docs'],
      projectIds: ['prj_web'],
      projectNames,
      environments,
    });

    expect(linkOnly.map((report) => [report.action, report.details?.linkedProjects])).to.deep.equal([
      [AuditActionEnum.VERCEL_PROJECTS_LINKED, [{ id: 'prj_docs', name: 'docs' }]],
    ]);
    expect(unlinkOnly.map((report) => [report.action, report.details?.unlinkedProjects])).to.deep.equal([
      [AuditActionEnum.VERCEL_PROJECTS_UNLINKED, [{ id: 'prj_docs', name: 'docs' }]],
    ]);
  });

  it('keeps a project Vercel gave no name by its id', () => {
    const [report] = vercelProjectLinksReports({
      configurationId: 'icfg_1',
      previousProjectIds: [],
      projectIds: ['prj_gone'],
      projectNames,
      environments,
    });

    expect(report.details?.linkedProjects).to.deep.equal([{ id: 'prj_gone' }]);
  });

  it('records nothing for a save that links the same projects again', () => {
    const reports = vercelProjectLinksReports({
      configurationId: 'icfg_1',
      previousProjectIds: ['prj_web', 'prj_docs'],
      projectIds: ['prj_docs', 'prj_web'],
      projectNames,
      environments,
    });

    expect(reports).to.deep.equal([]);
  });

  it('records a save that leaves the organization out as a disconnect only, listing the projects it unlinked', () => {
    const reports = vercelProjectLinksReports({
      configurationId: 'icfg_1',
      previousProjectIds: ['prj_web'],
      projectIds: undefined,
      projectNames,
      environments: [],
    });

    expect(reports).to.deep.equal([
      {
        action: AuditActionEnum.VERCEL_DISCONNECTED,
        resource: vercel,
        details: { unlinkedProjects: [{ id: 'prj_web', name: 'web' }] },
      },
    ]);
  });

  it('records a disconnect even when no projects were linked', () => {
    const reports = vercelProjectLinksReports({
      configurationId: 'icfg_1',
      previousProjectIds: [],
      projectIds: undefined,
      projectNames,
      environments: [],
    });

    expect(reports).to.deep.equal([{ action: AuditActionEnum.VERCEL_DISCONNECTED, resource: vercel }]);
  });
});
