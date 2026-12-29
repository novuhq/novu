import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WebSocketsQueueService } from '@novu/application-generic';
import { ChannelTypeEnum, MessageRepository } from '@novu/dal';
import { ChannelCTATypeEnum, WebSocketEventEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { GetSubscriber } from '../../../subscribers/usecases/get-subscriber';
import { mapToDto } from '../../utils/notification-mapper';
import { MarkManyNotificationsAsCommand } from '../mark-many-notifications-as/mark-many-notifications-as.command';
import { MarkManyNotificationsAs } from '../mark-many-notifications-as/mark-many-notifications-as.usecase';
import type { MarkNotificationAsCommand } from './mark-notification-as.command';
import { MarkNotificationAs } from './mark-notification-as.usecase';

const mockSubscriber: any = { _id: '6447aff5d89122e250412c79', subscriberId: '6447aff5d89122e250412c79' };
const mockMessage: any = {
  _id: '666c0dfa0b55d0f06f4aaa6c',
  content: '',
  read: false,
  archived: false,
  createdAt: new Date(),
  lastReadAt: new Date(),
  channel: ChannelTypeEnum.IN_APP,
  subscriber: mockSubscriber,
  actorSubscriber: mockSubscriber,
  cta: {
    type: ChannelCTATypeEnum.REDIRECT,
    data: {},
  },
};

describe('MarkNotificationAs', () => {
  let updateNotification: MarkNotificationAs;
  let markManyNotificationsAsMock: sinon.SinonStubbedInstance<MarkManyNotificationsAs>;
  let getSubscriberMock: sinon.SinonStubbedInstance<GetSubscriber>;
  let messageRepositoryMock: sinon.SinonStubbedInstance<MessageRepository>;
  let webSocketsQueueServiceMock: sinon.SinonStubbedInstance<WebSocketsQueueService>;

  beforeEach(() => {
    markManyNotificationsAsMock = sinon.createStubInstance(MarkManyNotificationsAs);
    getSubscriberMock = sinon.createStubInstance(GetSubscriber);
    messageRepositoryMock = sinon.createStubInstance(MessageRepository);
    webSocketsQueueServiceMock = sinon.createStubInstance(WebSocketsQueueService);

    updateNotification = new MarkNotificationAs(
      markManyNotificationsAsMock as any,
      getSubscriberMock as any,
      messageRepositoryMock as any,
      webSocketsQueueServiceMock as any
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  it('should throw exception when subscriber is not found', async () => {
    const command: MarkNotificationAsCommand = {
      environmentId: '6447aff3d89122e250412c23',
      organizationId: '6447aff3d89122e250412c1d',
      subscriberId: '6447aff5d89122e250412c79',
      notificationId: '666c0dfa0b55d0f06f4aaa1f',
      read: true,
    };

    getSubscriberMock.execute.resolves(undefined);

    try {
      await updateNotification.execute(command);
    } catch (error) {
      expect(error).to.be.instanceOf(BadRequestException);
      expect(error.message).to.equal(`Subscriber with id: ${command.subscriberId} is not found.`);
    }
  });

  it('should throw exception when the message is not found', async () => {
    const command: MarkNotificationAsCommand = {
      environmentId: '6447aff3d89122e250412c23',
      organizationId: '6447aff3d89122e250412c1d',
      subscriberId: '6447aff5d89122e250412c79',
      notificationId: '666c0dfa0b55d0f06f4aaa1f',
      read: true,
    };

    getSubscriberMock.execute.resolves(mockSubscriber);
    messageRepositoryMock.findOneForInbox.resolves(undefined);

    try {
      await updateNotification.execute(command);
    } catch (error) {
      expect(error).to.be.instanceOf(NotFoundException);
      expect(error.message).to.equal(`Notification with id: ${command.notificationId} is not found.`);
    }
  });

  it('should call the mark many notifications usecase to update the status', async () => {
    const command: MarkNotificationAsCommand = {
      environmentId: '6447aff3d89122e250412c23',
      organizationId: '6447aff3d89122e250412c1d',
      subscriberId: '6447aff5d89122e250412c79',
      notificationId: mockMessage._id,
      read: true,
    };
    const updatedMessageMock = { ...mockMessage, read: true };

    getSubscriberMock.execute.resolves(mockSubscriber);
    messageRepositoryMock.findOneForInbox.onFirstCall().resolves(mockMessage);
    messageRepositoryMock.findOneForInbox.onSecondCall().resolves(updatedMessageMock);
    markManyNotificationsAsMock.execute.resolves();

    const updatedMessage = await updateNotification.execute(command);

    expect(markManyNotificationsAsMock.execute.calledOnce).to.be.true;
    expect(markManyNotificationsAsMock.execute.firstCall.args).to.deep.equal([
      MarkManyNotificationsAsCommand.create({
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        subscriberId: command.subscriberId,
        ids: [command.notificationId],
        read: command.read,
        archived: command.archived,
        snoozedUntil: command.snoozedUntil,
        contextKeys: command.contextKeys,
      }),
    ]);
    expect(mapToDto(updatedMessageMock)).to.deep.equal(updatedMessage);
  });

  const sentEvents = async (command: Partial<MarkNotificationAsCommand>, updated: Record<string, unknown>) => {
    getSubscriberMock.execute.resolves(mockSubscriber);
    messageRepositoryMock.findOneForInbox.onFirstCall().resolves(mockMessage);
    messageRepositoryMock.findOneForInbox.onSecondCall().resolves({ ...mockMessage, ...updated });

    await updateNotification.execute({
      environmentId: '6447aff3d89122e250412c23',
      organizationId: '6447aff3d89122e250412c1d',
      subscriberId: mockSubscriber.subscriberId,
      notificationId: mockMessage._id,
      ...command,
    });

    const [jobs] = webSocketsQueueServiceMock.addBulk.firstCall.args;

    return jobs.map(({ data }) => [data?.event, data?.payload]);
  };

  it('should tell the open Inbox what changed, with the notification', async () => {
    const lastReadDate = '2026-01-01T00:00:00.000Z';
    const updated: any = { read: true, lastReadDate };

    expect(await sentEvents({ read: true }, updated)).to.deep.equal([
      [
        WebSocketEventEnum.UPDATED,
        {
          notificationIds: [mockMessage._id],
          changes: { isRead: true, readAt: lastReadDate },
          notification: mapToDto({ ...mockMessage, ...updated }),
        },
      ],
      [WebSocketEventEnum.UNREAD, undefined],
    ]);
  });

  it('should tell the open Inbox which notification was archived', async () => {
    expect(await sentEvents({ archived: true }, { read: true, archived: true })).to.deep.equal([
      [WebSocketEventEnum.ARCHIVED, { notificationIds: [mockMessage._id] }],
      [WebSocketEventEnum.UNREAD, undefined],
    ]);
  });
});
