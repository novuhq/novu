import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InboxService } from '../api';
import { NovuEventEmitter } from '../event-emitter';
import { ListNotificationsArgs, ListNotificationsResponse, Notification } from '../notifications';
import { ChannelType, SeverityLevelEnum } from '../types';
import { NotificationsCache } from './notifications-cache';

describe('NotificationsCache', () => {
  let notificationsCache: NotificationsCache;
  let mockEmitter: NovuEventEmitter;
  let mockInboxService: InboxService;
  let notification1: Notification;
  let notification2: Notification;

  beforeEach(() => {
    mockEmitter = {
      on: vi.fn(),
      emit: vi.fn(),
    } as unknown as NovuEventEmitter;

    mockInboxService = {
      fetchNotifications: vi.fn(),
    } as unknown as InboxService;
    notificationsCache = new NotificationsCache({
      emitter: mockEmitter,
      inboxService: mockInboxService,
    });

    notification1 = new Notification(
      {
        id: '1',
        transactionId: 'tx-1',
        body: 'test1',
        isRead: false,
        isArchived: false,
        isSeen: false,
        isSnoozed: false,
        to: { id: '1', subscriberId: '1' },
        createdAt: new Date().toISOString(),
        channelType: ChannelType.IN_APP,
        workflow: {
          id: 'test-workflow-1',
          critical: true,
          identifier: 'test-workflow-1',
          name: 'Test Workflow 1',
          tags: ['tag1'],
          severity: SeverityLevelEnum.NONE,
        },
        severity: SeverityLevelEnum.NONE,
        tags: ['tag1'],
      },
      mockEmitter,
      mockInboxService
    );
    notification2 = new Notification(
      {
        id: '2',
        transactionId: 'tx-2',
        body: 'test2',
        isRead: false,
        isSeen: false,
        isArchived: false,
        isSnoozed: false,
        to: { id: '2', subscriberId: '2' },
        createdAt: new Date().toISOString(),
        channelType: ChannelType.IN_APP,
        workflow: {
          id: 'test-workflow-2',
          critical: false,
          identifier: 'test-workflow-2',
          name: 'Test Workflow 2',
          tags: ['tag1'],
          severity: SeverityLevelEnum.NONE,
        },
        severity: SeverityLevelEnum.NONE,
        tags: ['tag1'],
      },
      mockEmitter,
      mockInboxService
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should normalize plain notification objects when storing in cache', () => {
    const args = { tags: ['tag1'], limit: 10, offset: 0 };
    const plainNotification = {
      id: '1',
      transactionId: 'tx-1',
      body: 'test1',
      isRead: false,
      isArchived: false,
      isSeen: false,
      isSnoozed: false,
      to: { id: '1', subscriberId: '1' },
      createdAt: new Date().toISOString(),
      channelType: ChannelType.IN_APP,
      workflow: {
        id: 'test-workflow-1',
        critical: true,
        identifier: 'test-workflow-1',
        name: 'Test Workflow 1',
        tags: ['tag1'],
        severity: SeverityLevelEnum.NONE,
      },
      severity: SeverityLevelEnum.NONE,
    };
    const data = {
      hasMore: false,
      filter: {},
      notifications: [plainNotification],
    };

    notificationsCache.set(args, data as unknown as ListNotificationsResponse);
    const result = notificationsCache.getAll(args);

    expect(result?.notifications[0]).toBeInstanceOf(Notification);
    expect(typeof result?.notifications[0].read).toBe('function');
  });

  it('should normalize plain notification objects when updating cache', () => {
    const args: ListNotificationsArgs = { limit: 10, offset: 0, tags: ['tag1'], read: false, archived: false };
    const plainNotification = {
      ...notification1,
      body: 'Updated Notification',
    };
    const data: ListNotificationsResponse = { hasMore: false, filter: {}, notifications: [notification1] };

    notificationsCache.set(args, data);
    (notificationsCache as any).handleNotificationEvent()({ data: plainNotification });

    const result = notificationsCache.getAll(args);

    expect(result?.notifications[0]).toBeInstanceOf(Notification);
    expect(typeof result?.notifications[0].read).toBe('function');
    expect(result?.notifications[0].body).toBe('Updated Notification');
  });

  it('should set and get notifications from the cache', () => {
    const args = { tags: ['tag1'], limit: 10, offset: 0 };
    const filter = { tags: ['tag1'] };
    const data = {
      hasMore: false,
      filter: {},
      notifications: [notification1],
    };

    notificationsCache.set(args, data);
    const result = notificationsCache.getAll(args);

    expect(result).toEqual({
      hasMore: false,
      filter,
      notifications: [notification1],
    });
  });

  it('should clear specific filter from the cache', () => {
    const args = { tags: ['tag1'], limit: 10, offset: 0 };
    const data = {
      hasMore: false,
      filter: {},
      notifications: [notification1],
    };
    notificationsCache.set(args, data);

    const filter = { tags: args.tags };
    notificationsCache.clear(filter);

    const result = notificationsCache.getAll(args);
    expect(result).toBeUndefined();
  });

  it('should clear specific filter from the cache but leave the others', () => {
    const args1 = { tags: ['tag1'], limit: 10, offset: 0 };
    const args2 = { tags: ['newsletter'], limit: 10, offset: 0 };
    const data = {
      hasMore: false,
      filter: {},
      notifications: [notification1],
    };
    notificationsCache.set(args1, data);
    notificationsCache.set(args2, data);

    const filter = { tags: args1.tags };
    notificationsCache.clear(filter);

    const result1 = notificationsCache.getAll(args1);
    expect(result1).toBeUndefined();
    const result2 = notificationsCache.getAll(args2);
    expect(result2).toEqual({
      hasMore: false,
      filter: { tags: ['newsletter'] },
      notifications: [notification1],
    });
  });

  it('should clear all caches', () => {
    const args1 = { tags: ['tag1'], limit: 10, offset: 0 };
    const args2 = { tags: ['newsletter'], limit: 10, offset: 0 };
    const data = {
      hasMore: false,
      filter: {},
      notifications: [notification1],
    };
    notificationsCache.set(args1, data);
    notificationsCache.set(args2, data);

    notificationsCache.clearAll();

    const result1 = notificationsCache.getAll(args1);
    expect(result1).toBeUndefined();
    const result2 = notificationsCache.getAll(args2);
    expect(result2).toBeUndefined();
  });

  it('should get unique notifications based on tags', () => {
    const args1 = { tags: ['tag1'], limit: 10, offset: 0 };
    const data1: ListNotificationsResponse = {
      hasMore: false,
      filter: {},
      notifications: [notification1],
    };

    const args2 = { tags: ['tag1'], limit: 10, offset: 1 };
    const data2: ListNotificationsResponse = {
      hasMore: false,
      filter: {},
      notifications: [notification2],
    };

    const args3 = { tags: ['tag2'], limit: 10, offset: 1 };
    const data3: ListNotificationsResponse = {
      hasMore: false,
      filter: {},
      notifications: [notification2],
    };

    notificationsCache.set(args1, data1);
    notificationsCache.set(args2, data2);
    notificationsCache.set(args3, data3);

    const result = notificationsCache.getUniqueNotifications({ tags: ['tag1'] });
    expect(result).toEqual([notification1, notification2]);
  });

  it('should get unique read notifications based on tags', () => {
    const updated1 = new Notification({ ...notification1, isRead: true }, mockEmitter, mockInboxService);
    const updated2 = new Notification({ ...notification2, isRead: true }, mockEmitter, mockInboxService);
    const updated3 = new Notification({ ...notification2, id: '3' }, mockEmitter, mockInboxService);

    const args1 = { tags: ['tag1'], limit: 10, offset: 0 };
    const data1: ListNotificationsResponse = {
      hasMore: false,
      filter: {},
      notifications: [updated1, updated2],
    };

    const args2 = { tags: ['tag1'], limit: 10, offset: 1 };
    const data2: ListNotificationsResponse = {
      hasMore: false,
      filter: {},
      notifications: [updated3],
    };

    const args3 = { tags: ['tag2'], limit: 10, offset: 0 };
    const data3: ListNotificationsResponse = {
      hasMore: false,
      filter: {},
      notifications: [notification2],
    };

    notificationsCache.set(args1, data1);
    notificationsCache.set(args2, data2);
    notificationsCache.set(args3, data3);

    let result = notificationsCache.getUniqueNotifications({ tags: ['tag1'], read: true });
    expect(result).toEqual([updated1, updated2]);

    result = notificationsCache.getUniqueNotifications({ tags: ['tag2'] });
    expect(result).toEqual([notification2]);
  });

  it('should remove notification from read:false bucket when marked as read', () => {
    const filter = { tags: ['tag1'], read: false, archived: false };
    const args: ListNotificationsArgs = { limit: 10, offset: 0, ...filter };
    const readNotification = new Notification(
      { ...notification1, isRead: true, readAt: new Date().toISOString() },
      mockEmitter,
      mockInboxService
    );
    const data: ListNotificationsResponse = {
      hasMore: false,
      filter,
      notifications: [notification1, notification2],
    };

    notificationsCache.set(args, data);
    (notificationsCache as any).handleNotificationEvent()({ data: readNotification });

    expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
      data: {
        hasMore: false,
        filter,
        notifications: [notification2],
      },
    });
  });

  it('should deduplicate notifications across cache keys with the same filter and different limits', () => {
    const filter = { tags: ['tag1'], read: false, archived: false };
    const args1: ListNotificationsArgs = { limit: 10, offset: 0, ...filter };
    const args2: ListNotificationsArgs = { limit: 20, offset: 0, ...filter };

    notificationsCache.set(args1, {
      hasMore: false,
      filter,
      notifications: [notification1, notification2],
    });
    notificationsCache.set(args2, {
      hasMore: false,
      filter,
      notifications: [notification1, notification2],
    });

    const result = notificationsCache.getAll(args1);

    expect(result?.notifications).toEqual([notification1, notification2]);
  });

  it('should remove notification from seen:false bucket when marked as seen', () => {
    const filter = { tags: ['tag1'], seen: false, archived: false };
    const args: ListNotificationsArgs = { limit: 10, offset: 0, ...filter };
    const seenNotification = new Notification(
      { ...notification1, isSeen: true, firstSeenAt: new Date().toISOString() },
      mockEmitter,
      mockInboxService
    );
    const data: ListNotificationsResponse = {
      hasMore: false,
      filter,
      notifications: [notification1, notification2],
    };

    notificationsCache.set(args, data);
    (notificationsCache as any).handleNotificationEvent()({ data: seenNotification });

    expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
      data: {
        hasMore: false,
        filter,
        notifications: [notification2],
      },
    });
  });

  it('should update notification and emit single event', () => {
    const filter = { tags: ['tag1'], read: false, archived: false };
    const args: ListNotificationsArgs = { limit: 10, offset: 0, ...filter };
    const updatedNotification = new Notification(
      { ...notification1, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const data: ListNotificationsResponse = { hasMore: false, filter, notifications: [notification1] };

    notificationsCache.set(args, data);
    (notificationsCache as any).handleNotificationEvent()({ data: updatedNotification });

    expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
      data: {
        hasMore: false,
        filter,
        notifications: [updatedNotification],
      },
    });
  });

  it('should remove notification and emit single event', () => {
    const filter = { tags: ['tag1'], read: false, archived: false };
    const args: ListNotificationsArgs = { limit: 10, offset: 0, ...filter };
    const updatedNotification = new Notification(
      { ...notification1, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const data: ListNotificationsResponse = { hasMore: false, filter, notifications: [notification1] };

    notificationsCache.set(args, data);
    (notificationsCache as any).handleNotificationEvent({ remove: true })({ data: updatedNotification });

    expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
      data: {
        hasMore: false,
        filter,
        notifications: [],
      },
    });
  });

  it('should update notification for different filters and emit two events', () => {
    const filter1 = { tags: ['tag1'], read: false, archived: false };
    const filter2 = { tags: ['tag2'], read: false, archived: false };
    const args1: ListNotificationsArgs = { limit: 10, offset: 0, ...filter1 };
    const args2: ListNotificationsArgs = { limit: 10, offset: 0, ...filter2 };
    const updatedNotification = new Notification(
      { ...notification1, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );

    notificationsCache.set(args1, { hasMore: false, filter: filter1, notifications: [notification1, notification2] });
    notificationsCache.set(args2, { hasMore: false, filter: filter2, notifications: [notification1, notification2] });
    (notificationsCache as any).handleNotificationEvent()({ data: updatedNotification });

    expect(mockEmitter.emit).toHaveBeenCalledTimes(2);
    expect(mockEmitter.emit).toHaveBeenNthCalledWith(1, 'notifications.list.updated', {
      data: {
        hasMore: false,
        filter: filter1,
        notifications: [updatedNotification, notification2],
      },
    });
    expect(mockEmitter.emit).toHaveBeenNthCalledWith(2, 'notifications.list.updated', {
      data: {
        hasMore: false,
        filter: filter2,
        notifications: [notification2],
      },
    });
  });

  it('should remove notification for different filters and emit two events', () => {
    const filter1 = { tags: ['tag1'], read: false, archived: false };
    const filter2 = { tags: ['tag2'], read: false, archived: false };
    const args1: ListNotificationsArgs = { limit: 10, offset: 0, ...filter1 };
    const args2: ListNotificationsArgs = { limit: 10, offset: 0, ...filter2 };
    const updatedNotification = new Notification(
      { ...notification1, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );

    notificationsCache.set(args1, { hasMore: false, filter: filter1, notifications: [notification1, notification2] });
    notificationsCache.set(args2, { hasMore: false, filter: filter2, notifications: [notification1, notification2] });
    (notificationsCache as any).handleNotificationEvent({ remove: true })({ data: updatedNotification });

    expect(mockEmitter.emit).toHaveBeenCalledTimes(2);
    expect(mockEmitter.emit).toHaveBeenNthCalledWith(1, 'notifications.list.updated', {
      data: {
        hasMore: false,
        filter: filter1,
        notifications: [notification2],
      },
    });
    expect(mockEmitter.emit).toHaveBeenNthCalledWith(2, 'notifications.list.updated', {
      data: {
        hasMore: false,
        filter: filter2,
        notifications: [notification2],
      },
    });
  });

  it('should update multiple notifications and emit single event', () => {
    const filter = { tags: ['tag1'], read: false, archived: false };
    const args: ListNotificationsArgs = { limit: 10, offset: 0, ...filter };
    const updatedNotification1 = new Notification(
      { ...notification1, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const updatedNotification2 = new Notification(
      { ...notification2, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const data: ListNotificationsResponse = {
      hasMore: false,
      filter,
      notifications: [notification1, notification2],
    };

    notificationsCache.set(args, data);
    (notificationsCache as any).handleNotificationEvent()({
      data: [updatedNotification1, updatedNotification2],
    });

    expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
      data: {
        hasMore: false,
        filter,
        notifications: [updatedNotification1, updatedNotification2],
      },
    });
  });

  it('should remove multiple notifications and emit single event', () => {
    const filter = { tags: ['tag1'], read: false, archived: false };
    const args: ListNotificationsArgs = { limit: 10, offset: 0, ...filter };
    const updatedNotification1 = new Notification(
      { ...notification1, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const updatedNotification2 = new Notification(
      { ...notification2, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const notification3 = new Notification({ ...notification1, id: '3' }, mockEmitter, mockInboxService);
    const data: ListNotificationsResponse = {
      hasMore: false,
      filter,
      notifications: [notification1, notification2, notification3],
    };

    notificationsCache.set(args, data);
    (notificationsCache as any).handleNotificationEvent({ remove: true })({
      data: [updatedNotification1, updatedNotification2],
    });

    expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
      data: {
        hasMore: false,
        filter,
        notifications: [notification3],
      },
    });
  });

  it('should update multiple notifications for different filters and emit two events', () => {
    const filter1 = { tags: ['tag1'], read: false, archived: false };
    const filter2 = { tags: ['tag2'], read: false, archived: false };
    const args1: ListNotificationsArgs = { limit: 10, offset: 0, ...filter1 };
    const args2: ListNotificationsArgs = { limit: 10, offset: 0, ...filter2 };
    const updatedNotification1 = new Notification(
      { ...notification1, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const notification2Tag2 = new Notification(
      { ...notification2, tags: ['tag2'], workflow: { ...notification2.workflow!, tags: ['tag2'] } },
      mockEmitter,
      mockInboxService
    );
    const updatedNotification2 = new Notification(
      { ...notification2Tag2, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );

    notificationsCache.set(args1, {
      hasMore: false,
      filter: filter1,
      notifications: [notification1],
    });
    notificationsCache.set(args2, {
      hasMore: false,
      filter: filter2,
      notifications: [notification2Tag2],
    });
    (notificationsCache as any).handleNotificationEvent()({
      data: [updatedNotification1, updatedNotification2],
    });

    expect(mockEmitter.emit).toHaveBeenCalledTimes(2);
    expect(mockEmitter.emit).toHaveBeenNthCalledWith(1, 'notifications.list.updated', {
      data: {
        hasMore: false,
        filter: filter1,
        notifications: [updatedNotification1],
      },
    });
    expect(mockEmitter.emit).toHaveBeenNthCalledWith(2, 'notifications.list.updated', {
      data: {
        hasMore: false,
        filter: filter2,
        notifications: [updatedNotification2],
      },
    });
  });

  it('should remove multiple notifications for different filters and emit two events', () => {
    const filter1 = { tags: ['tag1'], read: false, archived: false };
    const filter2 = { tags: ['tag2'], read: false, archived: false };
    const args1: ListNotificationsArgs = { limit: 10, offset: 0, ...filter1 };
    const args2: ListNotificationsArgs = { limit: 10, offset: 0, ...filter2 };
    const updatedNotification1 = new Notification(
      { ...notification1, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const updatedNotification2 = new Notification(
      { ...notification2, body: 'Updated Notification' },
      mockEmitter,
      mockInboxService
    );
    const notification3 = new Notification({ ...notification1, id: '3' }, mockEmitter, mockInboxService);

    notificationsCache.set(args1, {
      hasMore: false,
      filter: filter1,
      notifications: [notification1, notification3],
    });
    notificationsCache.set(args2, {
      hasMore: false,
      filter: filter2,
      notifications: [notification2, notification3],
    });
    (notificationsCache as any).handleNotificationEvent({ remove: true })({
      data: [updatedNotification1, updatedNotification2],
    });

    expect(mockEmitter.emit).toHaveBeenCalledTimes(2);
    expect(mockEmitter.emit).toHaveBeenNthCalledWith(1, 'notifications.list.updated', {
      data: {
        hasMore: false,
        filter: filter1,
        notifications: [notification3],
      },
    });
    expect(mockEmitter.emit).toHaveBeenNthCalledWith(2, 'notifications.list.updated', {
      data: {
        hasMore: false,
        filter: filter2,
        notifications: [notification3],
      },
    });
  });

  describe('applyChange', () => {
    const page = (notifications: Notification[], hasMore = false): ListNotificationsResponse => ({
      hasMore,
      filter: {},
      notifications,
    });
    const idsIn = (args: ListNotificationsArgs) => notificationsCache.getAll(args)?.notifications.map(({ id }) => id);

    it('should take the notifications off every page of the list and emit it once', () => {
      notificationsCache.set({ limit: 10, archived: false }, page([notification1], true));
      notificationsCache.set({ limit: 10, archived: false, after: '1' }, page([notification2]));

      const nextPage = notificationsCache.applyChange({ notificationIds: ['1', 'not-loaded'] }, { archived: false });

      expect(nextPage).toBeUndefined();
      expect(idsIn({ limit: 10, archived: false })).toEqual(['2']);
      expect(mockEmitter.emit).toHaveBeenCalledTimes(1);
      expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
        data: { hasMore: false, filter: { archived: false }, notifications: [notification2] },
      });
    });

    it('should leave the lists of other filters alone', () => {
      notificationsCache.set({ limit: 10, archived: false }, page([notification1]));
      notificationsCache.set({ limit: 10, read: false }, page([notification1]));

      notificationsCache.applyChange({ notificationIds: ['1'] }, { read: false, tags: undefined });

      expect(idsIn({ limit: 10, archived: false })).toEqual(['1']);
      expect(idsIn({ limit: 10, read: false })).toEqual([]);
    });

    it('should return the first page of an emptied list only when the server has more of it', () => {
      const withMore = { limit: 1, archived: false };
      notificationsCache.set(withMore, page([notification1], true));
      notificationsCache.set({ ...withMore, after: '1' }, page([notification2], true));
      notificationsCache.set({ limit: 1, read: false }, page([notification1]));

      expect(notificationsCache.applyChange({ notificationIds: ['1', '2'] }, { archived: false })).toEqual(withMore);
      expect(notificationsCache.has(withMore)).toBe(false);
      expect(mockEmitter.emit).not.toHaveBeenCalled();

      expect(notificationsCache.applyChange({ notificationIds: ['1', '2'] }, { read: false })).toBeUndefined();
      expect(mockEmitter.emit).toHaveBeenCalledTimes(1);
      expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
        data: { hasMore: false, filter: { read: false }, notifications: [] },
      });
    });

    it('should return the page after what is left when only the last pages are emptied', () => {
      const firstPage = { limit: 2, archived: false };
      const [third, fourth] = ['3', '4'].map((id) => ({ ...notification1, id }) as Notification);
      notificationsCache.set(firstPage, page([notification1, notification2], true));
      notificationsCache.set({ ...firstPage, after: '2' }, page([third], true));
      notificationsCache.set({ ...firstPage, after: '3' }, page([fourth], true));

      const nextPage = notificationsCache.applyChange({ notificationIds: ['2', '3', '4'] }, { archived: false });

      expect(nextPage).toEqual({ ...firstPage, after: '1' });
      expect(mockEmitter.emit).toHaveBeenCalledTimes(1);
      expect(mockEmitter.emit).toHaveBeenCalledWith('notifications.list.updated', {
        data: { hasMore: true, filter: { archived: false }, notifications: [notification1] },
      });
    });

    describe('with a changed status', () => {
      const listed = (id: string, overrides: Partial<Notification> = {}) =>
        ({ ...notification1, id, createdAt: `2026-01-0${id}T00:00:00.000Z`, ...overrides }) as Notification;
      const current = { archived: false, snoozed: false };
      const read = { isSeen: true, isRead: true, readAt: '2026-02-01T00:00:00.000Z' };

      it('should update the notifications that stay, and say nothing when they already have the change', () => {
        notificationsCache.set({ limit: 10, ...current }, page([listed('2'), listed('1')]));

        notificationsCache.applyChange({ notificationIds: ['2'], changes: read }, current);

        const [changed, untouched] = notificationsCache.getAll({ limit: 10, ...current })?.notifications ?? [];
        expect(changed).toMatchObject({ id: '2', body: 'test1', ...read });
        expect(changed).toBeInstanceOf(Notification);
        expect(untouched).toMatchObject({ id: '1', isRead: false });

        notificationsCache.applyChange({ notificationIds: ['2'], changes: read }, current);
        expect(mockEmitter.emit).toHaveBeenCalledTimes(1);
      });

      it('should take off the ones that no longer match the list', () => {
        const unread = { read: false, snoozed: false };
        notificationsCache.set({ limit: 10, ...unread }, page([listed('3'), listed('2'), listed('1')]));

        notificationsCache.applyChange({ notificationIds: ['3'], changes: read }, unread);
        notificationsCache.applyChange({ notificationIds: ['1'], changes: { isSnoozed: true } }, unread);

        expect(idsIn({ limit: 10, ...unread })).toEqual(['2']);
      });

      it('should move the ones that were seen between the lists of a custom Inbox', () => {
        const [fresh, earlier] = [{ seen: false }, { seen: true }];
        notificationsCache.set({ limit: 10, ...fresh }, page([listed('3'), listed('2')]));
        notificationsCache.set({ limit: 10, ...earlier }, page([listed('1', { isSeen: true })]));

        const change = {
          notificationIds: ['2'],
          changes: { isSeen: true },
          notification: listed('2', { isSeen: true }),
        };
        notificationsCache.applyChange(change, fresh);
        notificationsCache.applyChange(change, earlier);

        expect(idsIn({ limit: 10, ...fresh })).toEqual(['3']);
        expect(idsIn({ limit: 10, ...earlier })).toEqual(['2', '1']);
      });

      it.each([
        { entered: '4', expected: ['4', '3', '1'] },
        { entered: '2', expected: ['3', '2', '1'] },
        { entered: '0', expected: ['3', '1', '0'] },
      ])('should add the one that entered the list at its place by date ($entered)', ({ entered, expected }) => {
        notificationsCache.set({ limit: 1, ...current }, page([listed('3')], true));
        notificationsCache.set({ limit: 1, ...current, after: '3' }, page([listed('1')]));

        const change = { notificationIds: [entered], changes: { isSnoozed: false }, notification: listed(entered) };
        notificationsCache.applyChange(change, current);
        notificationsCache.applyChange(change, current);

        expect(idsIn({ limit: 1, ...current })).toEqual(expected);
      });

      it('should keep the actions of one that another browser tab passed on as plain data', () => {
        notificationsCache.set({ limit: 10, ...current }, page([]));

        const notification = structuredClone(listed('1'));
        notificationsCache.applyChange(
          { notificationIds: ['1'], changes: { isSnoozed: false }, notification },
          current
        );

        expect(notificationsCache.get({ limit: 10, ...current })?.notifications[0]).toBeInstanceOf(Notification);
      });

      it('should leave one that belongs after the loaded pages to the next page', () => {
        notificationsCache.set({ limit: 1, ...current }, page([listed('3')], true));

        notificationsCache.applyChange(
          { notificationIds: ['1'], changes: { isSnoozed: false }, notification: listed('1') },
          current
        );

        expect(idsIn({ limit: 1, ...current })).toEqual(['3']);
        expect(mockEmitter.emit).not.toHaveBeenCalled();
      });

      describe('of notifications that only have their ids', () => {
        const earlier = { seen: true };
        const seen = (...notificationIds: string[]) => ({ notificationIds, changes: { isSeen: true } });

        it('should load all the loaded ones again with the ones that entered, and show them at once', () => {
          notificationsCache.set({ limit: 1, ...earlier }, page([listed('4')], true));
          notificationsCache.set({ limit: 1, ...earlier, after: '4' }, page([listed('2')], true));

          const change = seen('5', '3');
          expect(notificationsCache.startReload(change, earlier)).toEqual({ limit: 4, ...earlier });
          notificationsCache.finishReload(
            change,
            earlier,
            page([listed('5'), listed('4'), listed('3'), listed('2')], true)
          );

          expect(idsIn({ limit: 1, ...earlier })).toEqual(['5', '4', '3', '2']);
          expect(mockEmitter.emit).toHaveBeenCalledTimes(1);
        });

        it('should ask for at most what the API lists in one request', () => {
          notificationsCache.set({ limit: 10, ...earlier }, page([]));

          const ids = Array.from({ length: 500 }, (_, index) => String(index));
          expect(notificationsCache.startReload(seen(...ids), earlier)?.limit).toBe(100);
        });

        it('should ask once for two hooks with the same list, and keep only the answer to the last change', () => {
          notificationsCache.set({ limit: 10, ...earlier }, page([]));
          const [first, second] = [seen('1'), seen('2')];

          expect(notificationsCache.startReload(first, earlier)).toBeDefined();
          expect(notificationsCache.startReload(first, earlier)).toBeUndefined();
          expect(notificationsCache.startReload(second, earlier)).toBeDefined();
          notificationsCache.finishReload(second, earlier, page([listed('2'), listed('1')]));
          notificationsCache.finishReload(first, earlier, page([listed('1')]));

          expect(idsIn({ limit: 10, ...earlier })).toEqual(['2', '1']);
        });

        it('should ask again when the list changed in the meantime, also with a page that was loaded', () => {
          notificationsCache.set({ limit: 2, ...earlier }, page([listed('2'), listed('1')], true));
          const change = seen('5', '3');
          notificationsCache.startReload(change, earlier);

          const entered = {
            notificationIds: ['4'],
            changes: { isSeen: true },
            notification: listed('4', { isSeen: true }),
          };
          notificationsCache.applyChange(entered, earlier);
          const old = page([listed('5'), listed('3'), listed('2'), listed('1')]);
          expect(notificationsCache.finishReload(change, earlier, old)).toEqual({ limit: 5, ...earlier });
          expect(idsIn({ limit: 2, ...earlier })).toEqual(['4', '2', '1']);

          notificationsCache.set({ limit: 2, ...earlier, after: '1' }, page([listed('0')]));
          expect(notificationsCache.finishReload(change, earlier, old)).toEqual({ limit: 6, ...earlier });

          const latest = page(['5', '4', '3', '2', '1', '0'].map((id) => listed(id)));
          expect(notificationsCache.finishReload(change, earlier, latest)).toBeUndefined();
          expect(idsIn({ limit: 2, ...earlier })).toEqual(['5', '4', '3', '2', '1', '0']);
        });

        it('should drop the answer when the list was cleared in the meantime', () => {
          notificationsCache.set({ limit: 10, ...earlier }, page([]));
          const change = seen('1');
          notificationsCache.startReload(change, earlier);

          notificationsCache.clearAll();
          notificationsCache.finishReload(change, earlier, page([listed('1')]));

          expect(idsIn({ limit: 10, ...earlier })).toBeUndefined();
        });

        it.each([
          { name: 'they leave the list', filter: { seen: false } },
          { name: 'the list does not depend on the change', filter: current },
          {
            name: 'another part of the filter keeps them out',
            filter: { seen: true, archived: false },
            archived: true,
          },
        ])('should not load the list again when $name', ({ filter, archived }) => {
          notificationsCache.set({ limit: 10, ...filter }, page([]));
          const change = seen('1');

          expect(
            notificationsCache.startReload(
              { ...change, changes: { ...change.changes, ...(archived && { isArchived: true }) } },
              filter
            )
          ).toBeUndefined();
        });

        it('should not load the list again when it already has them, or was never loaded', () => {
          notificationsCache.set({ limit: 10, ...earlier }, page([listed('1')]));

          expect(notificationsCache.startReload(seen('1'), earlier)).toBeUndefined();
          expect(notificationsCache.startReload(seen('2'), { seen: true, read: true })).toBeUndefined();
        });
      });

      it('should not add one that this change did not bring into the list', () => {
        const high = { ...current, severity: SeverityLevelEnum.HIGH };
        const news = { ...current, tags: ['news'] };
        for (const filter of [current, high, news]) {
          notificationsCache.set({ limit: 10, ...filter }, page([]));
        }

        // Archived in this client a moment ago: the event of the read before it must not bring it back.
        notificationsCache.applyChange(
          { notificationIds: ['1'], changes: read, notification: listed('1', read) },
          current
        );
        const unsnoozed = { notificationIds: ['1'], changes: { isSnoozed: false }, notification: listed('1') };
        notificationsCache.applyChange(unsnoozed, high);
        notificationsCache.applyChange(unsnoozed, news);

        expect([current, high, news].map((filter) => idsIn({ limit: 10, ...filter }))).toEqual([[], [], []]);
      });
    });
  });

  it('should dedupe notifications by id in unshift', () => {
    const args = { tags: ['tag1'], limit: 10, offset: 0 };

    notificationsCache.set(args, {
      hasMore: false,
      filter: {},
      notifications: [notification1],
    });

    notificationsCache.unshift(args, {
      id: notification1.id,
      transactionId: notification1.transactionId,
      createdAt: new Date().toISOString(),
      isRead: false,
      isSeen: false,
      isArchived: false,
      isSnoozed: false,
      channelType: ChannelType.IN_APP,
      to: { subscriberId: '1' },
      body: 'updated body',
      subject: 'subject',
      tags: [],
      data: {},
      severity: SeverityLevelEnum.NONE,
    });

    const result = notificationsCache.getAll(args);
    expect(result?.notifications.length).toBe(1);
    expect(result?.notifications[0].body).toBe('updated body');
  });

  it('should prepend new notification in unshift without duplicates', () => {
    const args = { tags: ['tag1'], limit: 10, offset: 0 };

    notificationsCache.set(args, {
      hasMore: false,
      filter: {},
      notifications: [notification1],
    });

    notificationsCache.unshift(args, {
      id: 'new-id',
      transactionId: 'tx-new',
      createdAt: new Date().toISOString(),
      isRead: false,
      isSeen: false,
      isArchived: false,
      isSnoozed: false,
      channelType: ChannelType.IN_APP,
      to: { subscriberId: '1' },
      body: 'new body',
      subject: 'subject',
      tags: [],
      data: {},
      severity: SeverityLevelEnum.NONE,
    });

    const result = notificationsCache.getAll(args);
    expect(result?.notifications.length).toBe(2);
    expect(result?.notifications[0].id).toBe('new-id');
  });
});
