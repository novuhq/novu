import { defineRedactor, listOf } from '@novu/application-generic';
import { InboxNotificationDtoRedactor } from '../../inbox/dtos/inbox-notification.dto.redactor';
import { GetSubscriberNotificationsResponseDto } from './get-subscriber-notifications-response.dto';

/** The filter echoes the caller's own query, and a search by hidden `data` is refused before it runs. */
export const GetSubscriberNotificationsResponseDtoRedactor = defineRedactor<GetSubscriberNotificationsResponseDto>(
  {
    data: listOf(InboxNotificationDtoRedactor),
    hasMore: 'visible',
    filter: 'visible',
  },
  'GetSubscriberNotificationsResponseDto'
);
