import {
  FeedRepository,
  LayoutRepository,
  MessageTemplateRepository,
  NotificationGroupRepository,
  NotificationTemplateRepository,
} from '@novu/dal';
import { ChannelTypeEnum, StepTypeEnum } from '@novu/shared';
import { NotificationTemplateService, UserSession } from '@novu/testing';
import { expect } from 'chai';

type References = { groupId: string; feedId: string; layoutId: string };

describe('Workflow references ownership - /workflows (POST, PUT) #novu-v2', () => {
  let session: UserSession;
  let own: References;
  let foreign: References;
  const feedRepository = new FeedRepository();
  const layoutRepository = new LayoutRepository();
  const notificationGroupRepository = new NotificationGroupRepository();
  const messageTemplateRepository = new MessageTemplateRepository();
  const workflowRepository = new NotificationTemplateRepository();

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    const otherSession = new UserSession();
    await otherSession.initialize();

    own = await createReferences(session, 'own');
    foreign = await createReferences(otherSession, 'foreign');
  });

  async function createReferences(owner: UserSession, name: string): Promise<References> {
    const scope = { _environmentId: owner.environment._id, _organizationId: owner.organization._id };
    const group = await notificationGroupRepository.create({ ...scope, name });
    const feed = await feedRepository.create({ ...scope, name, identifier: name });
    const layout = await layoutRepository.create({
      ...scope,
      _creatorId: owner.user._id,
      name,
      identifier: name,
      content: '{{{body}}}',
      contentType: 'customHtml',
      channel: ChannelTypeEnum.EMAIL,
      isDefault: false,
      deleted: false,
    });

    return { groupId: group._id, feedId: feed._id, layoutId: layout._id };
  }

  const inAppStep = (feedId?: string) => ({ template: { type: StepTypeEnum.IN_APP, content: 'Hello', feedId } });
  const emailStep = (layoutId?: string) => ({
    template: { type: StepTypeEnum.EMAIL, name: 'Email', subject: 'Hello', content: 'Hello', layoutId },
  });
  const withVariant = (variant: ReturnType<typeof inAppStep>) => ({
    ...inAppStep(),
    variants: [
      {
        ...variant,
        filters: [
          {
            isNegated: false,
            type: 'GROUP',
            value: 'AND',
            children: [{ on: 'tenant', field: 'name', value: 'Titans', operator: 'EQUAL' }],
          },
        ],
      },
    ],
  });

  const rejected: [string, (ids: References) => Record<string, unknown>, string][] = [
    ['notification group', ({ groupId }) => ({ notificationGroupId: groupId, steps: [] }), 'Notification group'],
    ['feed', ({ feedId }) => ({ steps: [inAppStep(feedId)] }), 'Feed'],
    ['layout', ({ layoutId }) => ({ steps: [emailStep(layoutId)] }), 'Layout'],
    ['feed in a variant', ({ feedId }) => ({ steps: [withVariant(inAppStep(feedId))] }), 'Feed'],
  ];

  async function createWorkflow() {
    return new NotificationTemplateService(
      session.user._id,
      session.organization._id,
      session.environment._id
    ).createTemplate({ noFeedId: true, noLayoutId: true });
  }

  for (const [label, buildBody, entity] of rejected) {
    it(`should not create a workflow with a ${label} of another organization`, async () => {
      const name = `create ${label}`;
      const { status, body } = await session.testAgent
        .post('/v1/workflows')
        .send({ notificationGroupId: own.groupId, name, ...buildBody(foreign) });

      expect(status, JSON.stringify(body)).to.equal(404);
      expect(body.message).to.contain(`${entity} with id`);
      expect(await workflowRepository.count({ _environmentId: session.environment._id, name })).to.equal(0);
    });

    it(`should not update a workflow with a ${label} of another organization`, async () => {
      const workflow = await createWorkflow();
      const templatesQuery = {
        _environmentId: session.environment._id,
        _id: { $in: workflow.steps.map((step) => step._templateId) },
      };
      const templatesBefore = await messageTemplateRepository.find(templatesQuery);

      const { status, body } = await session.testAgent
        .put(`/v1/workflows/${workflow._id}`)
        .send({ name: 'changed', ...buildBody(foreign) });

      expect(status, JSON.stringify(body)).to.equal(404);
      expect(body.message).to.contain(`${entity} with id`);

      const stored = await workflowRepository.findById(workflow._id, session.environment._id);
      expect(stored?.name).to.equal(workflow.name);
      expect(stored?._notificationGroupId).to.equal(workflow._notificationGroupId);
      expect(await messageTemplateRepository.find(templatesQuery)).to.deep.equal(templatesBefore);
    });
  }

  it('should save the references of the same environment', async () => {
    const steps = [inAppStep(own.feedId), emailStep(own.layoutId)];
    const created = await session.testAgent
      .post('/v1/workflows')
      .send({ name: 'own references', notificationGroupId: own.groupId, steps });
    expect(created.status, JSON.stringify(created.body)).to.equal(201);

    const workflow = await createWorkflow();
    const updated = await session.testAgent
      .put(`/v1/workflows/${workflow._id}`)
      .send({ notificationGroupId: own.groupId, steps });
    expect(updated.status, JSON.stringify(updated.body)).to.equal(200);

    for (const id of [created.body.data._id, workflow._id]) {
      const stored = await workflowRepository.findById(id, session.environment._id);
      expect(stored?._notificationGroupId).to.equal(own.groupId);
      expect(stored?.steps[0].template?._feedId).to.equal(own.feedId);
      expect(stored?.steps[1].template?._layoutId).to.equal(own.layoutId);
    }
  });

  it('should accept uppercase IDs', async () => {
    const steps = [inAppStep(own.feedId.toUpperCase()), emailStep(own.layoutId.toUpperCase())];
    const { status, body } = await session.testAgent
      .post('/v1/workflows')
      .send({ name: 'uppercase', notificationGroupId: own.groupId.toUpperCase(), steps });
    expect(status, JSON.stringify(body)).to.equal(201);

    const stored = await workflowRepository.findById(body.data._id, session.environment._id);
    expect(stored?._notificationGroupId).to.equal(own.groupId);
    expect(stored?.steps[0].template?._feedId).to.equal(own.feedId);
    expect(stored?.steps[1].template?._layoutId).to.equal(own.layoutId);
  });

  for (const emptyId of ['null', 'undefined']) {
    it(`should not change any step when a layout ID is the text "${emptyId}"`, async () => {
      const workflow = await createWorkflow();
      const [first, second] = workflow.steps;
      const firstTemplateQuery = { _id: first._templateId, _environmentId: session.environment._id };
      const templateBefore = await messageTemplateRepository.findOne(firstTemplateQuery);

      const { status, body } = await session.testAgent.put(`/v1/workflows/${workflow._id}`).send({
        steps: [
          { _id: first._id, _templateId: first._templateId, ...inAppStep() },
          { _id: second._id, _templateId: second._templateId, ...emailStep(emptyId) },
        ],
      });

      expect(status, JSON.stringify(body)).to.equal(404);
      expect(await messageTemplateRepository.findOne(firstTemplateQuery)).to.deep.equal(templateBefore);
    });
  }

  it('should still update a workflow whose saved feed was deleted', async () => {
    const workflow = await createWorkflow();
    const [step] = workflow.steps;
    const deletedFeedId = FeedRepository.createObjectId();
    await messageTemplateRepository.update(
      { _id: step._templateId, _environmentId: session.environment._id },
      { $set: { _feedId: deletedFeedId } }
    );

    const { status, body } = await session.testAgent.put(`/v1/workflows/${workflow._id}`).send({
      name: 'changed',
      steps: [{ _id: step._id, _templateId: step._templateId, ...inAppStep(deletedFeedId) }],
    });

    expect(status, JSON.stringify(body)).to.equal(200);
  });

  it('should create a workflow from a blueprint without the feed and layout of its organization', async () => {
    const { status, body } = await session.testAgent.post('/v1/workflows').send({
      name: 'from blueprint',
      blueprintId: NotificationTemplateRepository.createObjectId(),
      notificationGroupId: foreign.groupId,
      notificationGroup: { name: 'own' },
      steps: [withVariant(inAppStep(foreign.feedId)), emailStep(foreign.layoutId)],
    });
    expect(status, JSON.stringify(body)).to.equal(201);

    const stored = await workflowRepository.findById(body.data._id, session.environment._id);
    expect(stored?._notificationGroupId).to.equal(own.groupId);
    expect(stored?.steps[0].variants?.[0].template?._feedId ?? null).to.equal(null);
    expect(stored?.steps[1].template?._layoutId ?? null).to.not.equal(foreign.layoutId);
  });

  it('should not list a notification group of another organization', async () => {
    const [linked, valid] = [await createWorkflow(), await createWorkflow()];
    const setGroup = (id: string, groupId: string) =>
      workflowRepository.update(
        { _id: id, _environmentId: session.environment._id },
        { $set: { _notificationGroupId: groupId } }
      );
    await setGroup(linked._id, foreign.groupId);
    await setGroup(valid._id, own.groupId);

    const { body } = await session.testAgent.get('/v1/workflows?limit=100');
    const findListed = (id: string) => body.data.find((workflow: { _id: string }) => workflow._id === id);

    expect(findListed(linked._id)).to.be.ok;
    expect(findListed(linked._id).notificationGroup ?? null).to.equal(null);
    expect(findListed(valid._id).notificationGroup.name).to.equal('own');
  });
});
