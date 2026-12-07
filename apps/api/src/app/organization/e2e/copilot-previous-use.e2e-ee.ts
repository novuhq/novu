import { AiChatRepository, Types } from '@novu/dal';
import { AiResourceTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

describe('Previous Copilot use - /organizations/settings/copilot/previous-use #novu-v2', () => {
  const aiChatRepository = new AiChatRepository();
  let session: UserSession;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  /** A chat with the previous Copilot, which saved one per member and workflow. */
  async function createChat({ organizationId, userId }: { organizationId: string; userId: string }) {
    await aiChatRepository.create({
      _organizationId: organizationId,
      _environmentId: session.environment._id,
      _userId: userId,
      resourceType: AiResourceTypeEnum.WORKFLOW,
      resourceId: 'workflow-id',
      messages: [],
      hasPendingChanges: false,
    });
  }

  async function getPreviousUse() {
    const { body } = await session.testAgent.get('/v1/organizations/settings/copilot/previous-use').expect(200);

    return body.data;
  }

  it('answers no for a member who never chatted with the previous Copilot', async () => {
    expect(await getPreviousUse()).to.deep.equal({ hasUsedPreviousCopilot: false });
  });

  it('answers yes once the member chatted with the previous Copilot', async () => {
    await createChat({ organizationId: session.organization._id, userId: session.user._id });

    expect(await getPreviousUse()).to.deep.equal({ hasUsedPreviousCopilot: true });
  });

  it("doesn't count another member's chat, or the member's chat in another organization", async () => {
    await createChat({ organizationId: session.organization._id, userId: new Types.ObjectId().toString() });
    await createChat({ organizationId: new Types.ObjectId().toString(), userId: session.user._id });

    expect(await getPreviousUse()).to.deep.equal({ hasUsedPreviousCopilot: false });
  });
});
