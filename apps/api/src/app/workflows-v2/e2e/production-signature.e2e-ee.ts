import { ApiServiceLevelEnum, MemberRoleEnum, ROLE_PERMISSIONS } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon, { type SinonStub } from 'sinon';
import { apiKeyHeader, signInAsAuthor, signInAsOwner, useDataPrivacyEnv } from '../../../../e2e/data-privacy-hide';
import { TestHttpEndpointUsecase } from '../usecases/test-http-endpoint/test-http-endpoint.usecase';

const CONTROLS = { method: 'POST', url: 'https://example.com', body: '{"chosen":"by the caller"}' };

/**
 * An HTTP request step is signed with the environment's secret key, over a body the caller picks, and the customer's
 * bridge would trust that signature. In Production only Owners, Admins and API keys get one.
 */
describe('Who gets a Production signature for an HTTP request step #novu-v2', () => {
  useDataPrivacyEnv({ IS_DATA_PRIVACY_ENABLED: 'false' });
  let session: UserSession;
  let previewPath: string;
  let testRequest: SinonStub;

  /** An organization on a plan with roles, in Production, with an HTTP request step. */
  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
    await session.switchToProdEnvironment();
    await seedHttpRequestStep();
    testRequest = sinon.stub(TestHttpEndpointUsecase.prototype, 'execute').resolves({ statusCode: 200 } as never);
  });

  /** Saved with the environment's own key, since a member can't create a workflow in Production. */
  async function seedHttpRequestStep() {
    const { body } = await session.testAgent
      .post('/v2/workflows')
      .set('authorization', apiKeyHeader(session))
      .send({
        name: 'Call',
        workflowId: 'call',
        active: true,
        __source: 'editor',
        steps: [{ name: 'Call', type: 'http_request', controlValues: CONTROLS }],
      })
      .expect(201);
    previewPath = `/v2/workflows/call/step/${body.data.steps[0].stepId}/preview`;
  }

  const sendTestRequest = () =>
    session.testAgent.post('/v2/workflows/steps/test-http-request').send({ controlValues: CONTROLS });

  async function preview(headers: Record<string, string> = {}) {
    const { body } = await session.testAgent
      .post(previewPath)
      .set(headers)
      .send({ controlValues: CONTROLS, previewPayload: {} })
      .expect(201);

    return body.data;
  }

  it('refuses a test request from an Author in Production, and sends nothing', async () => {
    await signInAsAuthor(session);

    const { body } = await sendTestRequest().expect(403);

    expect(body.message).to.equal('Only Owners and Admins can test an HTTP request in Production.');
    expect(testRequest.called).to.equal(false);
  });

  it('previews the step for an Author and a Viewer in Production without a signature', async () => {
    await signInAsAuthor(session);
    const forAuthor = await preview();

    await session.updateEETokenClaims({
      org_role: MemberRoleEnum.VIEWER,
      org_permissions: ROLE_PERMISSIONS[MemberRoleEnum.VIEWER],
    });
    const forViewer = await preview();

    for (const response of [forAuthor, forViewer]) {
      expect(response.result.preview).to.deep.include({ method: CONTROLS.method, url: CONTROLS.url });
      expect(JSON.stringify(response.result.preview.body)).to.include('by the caller');
      expect(response).to.not.have.property('novuSignature');
    }
  });

  it('signs for an Owner, an Admin and an API key in Production', async () => {
    await signInAsOwner(session);
    await sendTestRequest().expect(201);
    expect((await preview()).novuSignature).to.be.a('string');

    await session.updateEETokenClaims({ org_role: MemberRoleEnum.ADMIN });
    await sendTestRequest().expect(201);
    expect((await preview()).novuSignature).to.be.a('string');

    await signInAsAuthor(session);
    expect((await preview({ authorization: apiKeyHeader(session) })).novuSignature).to.be.a('string');
  });

  it('signs for an Author in Development', async () => {
    await session.switchToDevEnvironment();
    await seedHttpRequestStep();
    await signInAsAuthor(session);

    await sendTestRequest().expect(201);
    expect((await preview()).novuSignature).to.be.a('string');
  });

  it('signs for an Author in Production while roles are off', async () => {
    process.env.IS_RBAC_ENABLED = 'false';
    await signInAsAuthor(session);

    await sendTestRequest().expect(201);
    expect((await preview()).novuSignature).to.be.a('string');
  });
});
