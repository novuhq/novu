import { JobRepository, JobStatusEnum, MessageRepository } from '@novu/dal';
import { ChannelTypeEnum, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { ProcessUnsnoozeJobCommand } from './process-unsnooze-job.command';
import { ProcessUnsnoozeJob } from './process-unsnooze-job.usecase';

describe('ProcessUnsnoozeJob', () => {
  const jobRepository = new JobRepository();
  const messageRepository = new MessageRepository();
  const createdAt = new Date('2026-01-10T08:00:00.000Z');
  const firstDelivery = new Date('2026-01-10T08:00:01.000Z');

  let usecase: ProcessUnsnoozeJob;
  let run: { _environmentId: string; _organizationId: string; _notificationId: string; _subscriberId: string };
  let command: ProcessUnsnoozeJobCommand;
  let startedAt: number;

  const createMessage = (channel: ChannelTypeEnum, fields: Record<string, unknown> = {}) =>
    messageRepository.create({
      ...run,
      _templateId: MessageRepository.createObjectId(),
      _messageTemplateId: MessageRepository.createObjectId(),
      transactionId: 'transaction_1',
      templateIdentifier: 'welcome',
      channel,
      content: 'Hello',
      createdAt,
      ...fields,
    });

  const createSnoozedMessage = (fields: Record<string, unknown> = {}) =>
    createMessage(ChannelTypeEnum.IN_APP, {
      read: true,
      lastReadDate: firstDelivery,
      snoozedUntil: new Date(),
      ...fields,
    });

  const findMessage = async (id: string) => {
    const message = await messageRepository.findOne({ _id: id, _environmentId: run._environmentId });

    return { ...message, deliveredAt: (message?.deliveredAt ?? []).map((date) => new Date(date).getTime()) };
  };

  beforeEach(async () => {
    run = {
      _environmentId: MessageRepository.createObjectId(),
      _organizationId: MessageRepository.createObjectId(),
      _notificationId: MessageRepository.createObjectId(),
      _subscriberId: MessageRepository.createObjectId(),
    };
    const job = await jobRepository.create({
      ...run,
      _templateId: MessageRepository.createObjectId(),
      _userId: MessageRepository.createObjectId(),
      subscriberId: 'ada',
      identifier: 'welcome',
      transactionId: 'transaction_1',
      type: StepTypeEnum.IN_APP,
      status: JobStatusEnum.DELAYED,
      payload: { unsnooze: true },
    });
    command = ProcessUnsnoozeJobCommand.create({
      jobId: job._id,
      environmentId: run._environmentId,
      organizationId: run._organizationId,
    });
    usecase = new ProcessUnsnoozeJob(
      jobRepository,
      messageRepository,
      { add: sinon.stub().resolves() } as never,
      { execute: sinon.stub().resolves() } as never,
      { invalidateQuery: sinon.stub().resolves() } as never
    );
    startedAt = Date.now();
  });

  it('returns the notification as unread and new, and adds the delivery date to the ones it has', async () => {
    const snoozed = await createSnoozedMessage({ deliveredAt: [firstDelivery] });

    await usecase.execute(command);

    const message = await findMessage(snoozed._id);
    expect(message.snoozedUntil).to.equal(null);
    expect(message.read).to.equal(false);
    expect(message.lastReadDate).to.equal(null);
    expect(new Date(message.createdAt as string).getTime()).to.be.at.least(startedAt);
    expect(message.deliveredAt).to.have.length(2);
    expect(message.deliveredAt[0]).to.equal(firstDelivery.getTime());
    expect(message.deliveredAt[1]).to.be.at.least(startedAt);
  });

  it('gives a notification that has no delivery dates its creation date and the new one', async () => {
    const snoozed = await createSnoozedMessage();

    await usecase.execute(command);

    const message = await findMessage(snoozed._id);
    expect(message.snoozedUntil).to.equal(null);
    expect(message.deliveredAt).to.have.length(2);
    expect(message.deliveredAt[0]).to.equal(createdAt.getTime());
    expect(message.deliveredAt[1]).to.be.at.least(startedAt);
  });

  it('adds one delivery date to each message of the run, with or without earlier ones', async () => {
    const snoozed = await createSnoozedMessage({ deliveredAt: [firstDelivery] });
    const email = await createMessage(ChannelTypeEnum.EMAIL);

    await usecase.execute(command);

    expect((await findMessage(snoozed._id)).deliveredAt).to.have.length(2);
    expect((await findMessage(email._id)).deliveredAt).to.have.length(2);
  });

  it('unsnoozes a message that gets its first delivery date between the two updates', async () => {
    const receiptDate = new Date('2026-01-10T08:00:05.000Z');
    await createSnoozedMessage({ deliveredAt: [firstDelivery] });
    const email = await createMessage(ChannelTypeEnum.EMAIL);
    const update = messageRepository.update.bind(messageRepository);
    const stub = sinon.stub(messageRepository, 'update');
    stub.callsFake(async (...args: Parameters<typeof update>) => {
      const result = await update(...args);
      if (stub.callCount === 1) {
        // A delivery receipt of the email provider, as the enterprise inbound webhook stores it.
        await update({ _id: email._id, _environmentId: run._environmentId }, { $push: { deliveredAt: receiptDate } });
      }

      return result;
    });

    try {
      await usecase.execute(command);
    } finally {
      stub.restore();
    }

    const message = await findMessage(email._id);
    expect(message.snoozedUntil).to.equal(null);
    expect(new Date(message.createdAt as string).getTime()).to.be.at.least(startedAt);
    expect(message.deliveredAt).to.include(receiptDate.getTime());
    expect(message.deliveredAt[message.deliveredAt.length - 1]).to.be.at.least(startedAt);
  });

  it('sends plain update documents, because Amazon DocumentDB rejects an aggregation pipeline', async () => {
    await createSnoozedMessage({ deliveredAt: [firstDelivery] });
    const update = sinon.spy(messageRepository, 'update');

    await usecase.execute(command);

    expect(update.callCount).to.be.greaterThan(0);
    for (const [, updateBody] of update.args) {
      expect(updateBody).to.not.be.an('array');
    }
  });

  it('fails when the notification is no longer snoozed', async () => {
    await createSnoozedMessage({ snoozedUntil: null });

    try {
      await usecase.execute(command);
      expect.fail('the unsnooze job must fail');
    } catch (error) {
      expect(error.message).to.contain('Failed to unsnooze notification');
    }
  });
});
