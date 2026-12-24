import { Novu } from '@novu/api';
import { WorkflowCreationSourceEnum } from '@novu/api/models/components';
import { EnvironmentEntity, EnvironmentRepository, NotificationTemplateRepository } from '@novu/dal';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { initNovuClassSdkInternalAuth } from '../../shared/helpers/e2e/sdk/e2e-sdk.helper';

describe('Environment Publish & Diff with the target environment API key - /v2/environments/:targetEnvironmentId (POST) #novu-v2', () => {
  let session: UserSession;
  let novuClient: Novu;
  const environmentRepository = new EnvironmentRepository();
  const workflowRepository = new NotificationTemplateRepository();

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    novuClient = initNovuClassSdkInternalAuth(session);
  });

  async function getProductionEnvironment(): Promise<EnvironmentEntity> {
    const prodEnv = await environmentRepository.findOne({
      _parentId: session.environment._id,
      _organizationId: session.organization._id,
    });

    if (!prodEnv) {
      throw new Error('Production environment not found');
    }

    return prodEnv;
  }

  function apiKeyOf(environment: EnvironmentEntity): string {
    return environment.apiKeys[0].key;
  }

  async function createDevWorkflow(workflowId: string) {
    const { result } = await novuClient.workflows.create({
      name: `Workflow ${workflowId}`,
      workflowId,
      description: 'Workflow for target API key publish testing',
      active: true,
      steps: [
        {
          name: 'Email Step',
          type: 'email',
          controlValues: {
            subject: 'Test Subject',
            body: 'Test email content',
          },
        },
      ],
      source: WorkflowCreationSourceEnum.Editor,
    });

    return result;
  }

  it('should diff from Development with the target environment API key', async () => {
    const prodEnv = await getProductionEnvironment();
    await createDevWorkflow(`target-key-diff-${Date.now()}`);

    const { body } = await session.testAgent
      .post(`/v2/environments/${prodEnv._id}/diff`)
      .set('authorization', `ApiKey ${apiKeyOf(prodEnv)}`)
      .send({})
      .expect(200);

    expect(body.data.sourceEnvironmentId).to.equal(session.environment._id);
    expect(body.data.targetEnvironmentId).to.equal(prodEnv._id);
    expect(body.data.resources).to.be.an('array').that.is.not.empty;
  });

  it('should publish from Development with the target environment API key', async () => {
    const prodEnv = await getProductionEnvironment();
    const workflow = await createDevWorkflow(`target-key-publish-${Date.now()}`);

    const { body } = await session.testAgent
      .post(`/v2/environments/${prodEnv._id}/publish`)
      .set('authorization', `ApiKey ${apiKeyOf(prodEnv)}`)
      .send({ sourceEnvironmentId: session.environment._id })
      .expect(200);

    expect(body.data.summary.successful).to.equal(1);
    expect(body.data.summary.failed).to.equal(0);

    const publishedWorkflow = await workflowRepository.findOne({
      _environmentId: prodEnv._id,
      _organizationId: session.organization._id,
      triggers: { $elemMatch: { identifier: workflow.workflowId } },
    });

    expect(publishedWorkflow).to.be.ok;
  });

  it('should publish from Development to a custom environment with that environment API key', async () => {
    const stagingEnv = await session.createEnvironment('Staging');
    const workflow = await createDevWorkflow(`target-key-staging-${Date.now()}`);

    const { body } = await session.testAgent
      .post(`/v2/environments/${stagingEnv._id}/publish`)
      .set('authorization', `ApiKey ${apiKeyOf(stagingEnv)}`)
      .send({})
      .expect(200);

    expect(body.data.summary.successful).to.equal(1);

    const publishedWorkflow = await workflowRepository.findOne({
      _environmentId: stagingEnv._id,
      _organizationId: session.organization._id,
      triggers: { $elemMatch: { identifier: workflow.workflowId } },
    });

    expect(publishedWorkflow).to.be.ok;
  });

  it('should forbid publishing to an environment other than the API key environment', async () => {
    const prodEnv = await getProductionEnvironment();

    const { body } = await session.testAgent
      .post(`/v2/environments/${prodEnv._id}/publish`)
      .set('authorization', `ApiKey ${session.apiKey}`)
      .send({ dryRun: true });

    expect(body.statusCode).to.equal(403);
    expect(body.message).to.contain('Use the API key of the target environment');
  });

  it('should forbid the target environment API key from reading a source other than Development', async () => {
    const prodEnv = await getProductionEnvironment();
    const stagingEnv = await session.createEnvironment('Staging');

    for (const action of ['publish', 'diff']) {
      const { body } = await session.testAgent
        .post(`/v2/environments/${prodEnv._id}/${action}`)
        .set('authorization', `ApiKey ${apiKeyOf(prodEnv)}`)
        .send({ sourceEnvironmentId: stagingEnv._id });

      expect(body.statusCode).to.equal(403);
      expect(body.message).to.contain('can only read from the Development environment');
    }
  });
});
