import { ConversationActivityRepository, ConversationRepository } from '@novu/dal';
import { expect } from 'chai';
import sinon from 'sinon';
import { ConversationEventSequenceService } from './conversation-event-sequence.service';

describe('ConversationEventSequenceService', () => {
  function makeService(
    conversationRepository: Partial<ConversationRepository>,
    activityRepository: Partial<ConversationActivityRepository> = {}
  ) {
    return new ConversationEventSequenceService(
      conversationRepository as ConversationRepository,
      activityRepository as ConversationActivityRepository
    );
  }

  describe('mint', () => {
    it('initializes the high-watermark above existing history rows', async () => {
      const conversationRepository = {
        findOne: sinon.stub().resolves({ _id: 'conv-1', eventSequence: 0 }),
        allocateEventSequenceRange: sinon.stub().resolves([3]),
      };
      const activityRepository = {
        countActivities: sinon.stub().resolves(2),
      };
      const service = makeService(conversationRepository, activityRepository);

      const sequence = await service.mint({
        environmentId: 'env-1',
        organizationId: 'org-1',
        conversationId: 'conv-1',
      });

      expect(sequence).to.equal(3);
      expect(
        (conversationRepository.allocateEventSequenceRange as sinon.SinonStub).calledOnceWithExactly(
          'env-1',
          'org-1',
          'conv-1',
          1,
          2
        )
      ).to.equal(true);
    });

    it('skips the legacy bootstrap count when the high-watermark is already set', async () => {
      const conversationRepository = {
        findOne: sinon.stub().resolves({ _id: 'conv-1', eventSequence: 3 }),
        allocateEventSequenceRange: sinon.stub().resolves([4]),
      };
      const activityRepository = {
        countActivities: sinon.stub(),
      };
      const service = makeService(conversationRepository, activityRepository);

      const sequence = await service.mint({
        environmentId: 'env-1',
        organizationId: 'org-1',
        conversationId: 'conv-1',
      });

      expect(sequence).to.equal(4);
      expect((activityRepository.countActivities as sinon.SinonStub).called).to.equal(false);
    });

    it('allocates a contiguous range with one repository call', async () => {
      const conversationRepository = {
        findOne: sinon.stub().resolves({ _id: 'conv-1', eventSequence: 3 }),
        allocateEventSequenceRange: sinon.stub().resolves([4, 5, 6]),
      };
      const service = makeService(conversationRepository);

      const sequences = await service.mintRange(
        {
          environmentId: 'env-1',
          organizationId: 'org-1',
          conversationId: 'conv-1',
        },
        3
      );

      expect(sequences).to.deep.equal([4, 5, 6]);
      expect(
        (conversationRepository.allocateEventSequenceRange as sinon.SinonStub).calledOnceWithExactly(
          'env-1',
          'org-1',
          'conv-1',
          3,
          0
        )
      ).to.equal(true);
    });
  });

  describe('updateTitleAndMint', () => {
    const request = { environmentId: 'env-1', organizationId: 'org-1', conversationId: 'conv-1' };

    it('saves the title and mints its sequence in one repository write', async () => {
      const updated = { _id: 'conv-1', title: 'Onboarding flow', eventSequence: 8 };
      const conversationRepository = {
        findOne: sinon.stub().resolves({ _id: 'conv-1', eventSequence: 7 }),
        updateTitleWithEventSequence: sinon.stub().resolves(updated),
      };
      const service = makeService(conversationRepository);

      const result = await service.updateTitleAndMint(request, 'Onboarding flow');

      expect(result).to.equal(updated);
      expect(
        (conversationRepository.updateTitleWithEventSequence as sinon.SinonStub).calledOnceWithExactly(
          'env-1',
          'org-1',
          'conv-1',
          'Onboarding flow',
          0
        )
      ).to.equal(true);
    });

    it('starts above existing history rows on a conversation that predates sequencing', async () => {
      const conversationRepository = {
        findOne: sinon.stub().resolves({ _id: 'conv-1' }),
        updateTitleWithEventSequence: sinon.stub().resolves(null),
      };
      const activityRepository = {
        countActivities: sinon.stub().resolves(5),
      };
      const service = makeService(conversationRepository, activityRepository);

      const result = await service.updateTitleAndMint(request, 'Onboarding flow');

      expect(result).to.equal(null);
      expect(
        (conversationRepository.updateTitleWithEventSequence as sinon.SinonStub).calledOnceWithExactly(
          'env-1',
          'org-1',
          'conv-1',
          'Onboarding flow',
          5
        )
      ).to.equal(true);
    });
  });
});
