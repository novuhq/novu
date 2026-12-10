import { HttpService } from '@nestjs/axios';
import {
  CommunityOrganizationRepository,
  EnvironmentRepository,
  OrganizationRepository,
  PartnerTypeEnum,
} from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import { of } from 'rxjs';
import sinon from 'sinon';
import {
  expectMemberFromDashboard,
  expectNoAuditEvent,
  expectOneAuditEvent,
  useAuditedSession,
} from './audit-e2e.helpers';

const VERCEL_BASE_URL = 'https://api.vercel.audit-e2e.test';
const ACCESS_TOKEN = 'vercel-access-token-audit-1234';
const CLIENT_SECRET = 'vercel-client-secret-audit-5678';
const OAUTH_CODE = 'vercel-oauth-code-audit-9012';
const TEAM_ID = 'team_audit';
const CONFIGURATION_ID = 'icfg_audit';

/** The projects the fake Vercel API knows, by id. */
const PROJECTS: Record<string, string> = { prj_web: 'web', prj_docs: 'docs', prj_api: 'api' };

const VERCEL_ENV = ['VERCEL_BASE_URL', 'VERCEL_CLIENT_ID', 'VERCEL_CLIENT_SECRET', 'VERCEL_REDIRECT_URI'] as const;

describe('Audit log: Vercel #novu-v2', () => {
  const session = useAuditedSession();
  const organizationRepository = new CommunityOrganizationRepository();
  const environmentRepository = new EnvironmentRepository();
  const savedEnv: Partial<Record<(typeof VERCEL_ENV)[number], string>> = {};
  /** Every value Novu sent to the fake Vercel API, such as the keys it writes to linked projects. */
  let sentToVercel: unknown[];

  beforeEach(() => {
    for (const key of VERCEL_ENV) {
      savedEnv[key] = process.env[key];
    }

    process.env.VERCEL_BASE_URL = VERCEL_BASE_URL;
    process.env.VERCEL_CLIENT_ID = 'vercel-client-id-audit';
    process.env.VERCEL_CLIENT_SECRET = CLIENT_SECRET;
    process.env.VERCEL_REDIRECT_URI = 'https://dashboard.novu.test/partner-integrations/vercel';
    sentToVercel = [];
    fakeVercelApi();

    // The Clerk test client lists no memberships for a user, so the link flow finds the session's organization here.
    sinon
      .stub(OrganizationRepository.prototype, 'findByPartnerConfigurationId')
      .callsFake(async ({ configurationId }: { configurationId: string }) =>
        organizationRepository.find(
          { _id: session().organization._id, 'partnerConfigurations.configurationId': configurationId },
          { 'partnerConfigurations.$': 1 }
        )
      );
  });

  afterEach(() => {
    for (const key of VERCEL_ENV) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  /** Answers Novu's calls to Vercel the way Vercel does, and lets every other request through. */
  function fakeVercelApi() {
    for (const method of ['get', 'post', 'delete'] as const) {
      const original = HttpService.prototype[method];

      sinon.stub(HttpService.prototype, method).callsFake(function (
        this: HttpService,
        url: string,
        ...args: unknown[]
      ) {
        if (!isVercelApi(url)) {
          return (original as (...params: unknown[]) => unknown).call(this, url, ...args);
        }

        if (method !== 'get') {
          sentToVercel.push(args[0] instanceof URLSearchParams ? args[0].toString() : args[0]);
        }

        return of({ data: vercelResponse(method, new URL(url).pathname) });
      });
    }
  }

  /** Whether a request goes to the fake Vercel API, by its origin, so no other host passes for it. */
  function isVercelApi(url: string): boolean {
    try {
      return new URL(url).origin === VERCEL_BASE_URL;
    } catch {
      return false;
    }
  }

  function vercelResponse(method: string, path: string) {
    if (method === 'post' && path === '/v2/oauth/access_token') {
      return { access_token: ACCESS_TOKEN, team_id: TEAM_ID, token_type: 'Bearer' };
    }

    if (method === 'get' && path === '/v4/projects') {
      return {
        projects: Object.entries(PROJECTS).map(([id, name]) => ({
          id,
          name,
          env: [{ id: `env-${id}`, key: 'NOVU_SECRET_KEY', target: ['production'] }],
        })),
      };
    }

    const project = /^\/v9\/projects\/([^/]+)$/.exec(path)?.[1];

    // No deployment targets, so the link flow sets no bridge URL.
    if (method === 'get' && project && PROJECTS[project]) {
      return { id: project, name: PROJECTS[project], accountId: TEAM_ID };
    }

    return {};
  }

  async function linkProjects(projectIds: string[]) {
    await organizationRepository.upsertPartnerConfiguration({
      organizationId: session().organization._id,
      configuration: {
        accessToken: ACCESS_TOKEN,
        configurationId: CONFIGURATION_ID,
        teamId: TEAM_ID,
        projectIds,
        partnerType: PartnerTypeEnum.VERCEL,
      },
    });
  }

  function saveLinks(data: Record<string, string[]>) {
    return session()
      .testAgent.put('/v1/partner-integrations/vercel')
      .send({ configurationId: CONFIGURATION_ID, data })
      .expect(200);
  }

  async function organizationEnvironments(): Promise<Record<string, string>> {
    const environments = await environmentRepository.find({ _organizationId: session().organization._id }, '_id name');

    return Object.fromEntries(environments.map((environment) => [String(environment._id), environment.name]));
  }

  it('records a Vercel connection once, by its configuration and team, without the token or the app secret', async () => {
    await session()
      .testAgent.post('/v1/partner-integrations/vercel')
      .send({ vercelIntegrationCode: OAUTH_CODE, configurationId: CONFIGURATION_ID })
      .expect(201);

    const event = await expectOneAuditEvent(session(), AuditActionEnum.VERCEL_CONNECTED, [
      ACCESS_TOKEN,
      CLIENT_SECRET,
      OAUTH_CODE,
    ]);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.VERCEL_INTEGRATION,
      id: CONFIGURATION_ID,
      name: 'Vercel',
    });
    expect(event.details).to.deep.equal({ configurationId: CONFIGURATION_ID, teamId: TEAM_ID });
    expect(event._environmentId).to.equal(undefined);
  });

  it('records the projects a save linked and unlinked, under the environments whose keys they get', async () => {
    await linkProjects(['prj_web', 'prj_docs']);

    await saveLinks({ [session().organization._id]: ['prj_docs', 'prj_api'] });

    const keysSent = sentToVercel.flatMap((body) =>
      Array.isArray(body) ? body.map((variable: { value?: string }) => variable.value ?? '') : []
    );
    expect(keysSent, 'keys written to the linked projects').not.to.be.empty;

    const event = await expectOneAuditEvent(session(), AuditActionEnum.VERCEL_PROJECTS_LINKED, [
      ACCESS_TOKEN,
      ...keysSent.filter(Boolean),
    ]);
    expectMemberFromDashboard(event, session());
    expect(event.resource).to.deep.include({
      type: AuditResourceTypeEnum.VERCEL_INTEGRATION,
      id: CONFIGURATION_ID,
      name: 'Vercel',
    });

    const environments = await organizationEnvironments();
    expect(event.details).to.deep.equal({
      linkedProjects: [{ id: 'prj_api', name: 'api' }],
      unlinkedProjects: [{ id: 'prj_web', name: 'web' }],
      environments,
    });
    expect(event._environmentId).to.equal(undefined);
    expect((event.environmentIds ?? []).map(String)).to.have.members(Object.keys(environments));
  });

  it('records nothing when a save links the same projects again', async () => {
    await linkProjects(['prj_web']);

    await saveLinks({ [session().organization._id]: ['prj_web'] });

    await expectNoAuditEvent(session(), AuditActionEnum.VERCEL_PROJECTS_LINKED);
  });

  it('records a save without the organization as unlinking every project and disconnecting Vercel', async () => {
    await linkProjects(['prj_web', 'prj_docs']);

    await saveLinks({});

    const event = await expectOneAuditEvent(session(), AuditActionEnum.VERCEL_PROJECTS_LINKED, [ACCESS_TOKEN]);
    expectMemberFromDashboard(event, session());
    expect(event.details).to.deep.equal({
      unlinkedProjects: [
        { id: 'prj_web', name: 'web' },
        { id: 'prj_docs', name: 'docs' },
      ],
      disconnected: true,
    });
    expect(event.environmentIds ?? []).to.be.empty;
  });
});
