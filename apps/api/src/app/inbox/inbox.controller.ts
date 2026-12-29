import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiExcludeController } from '@nestjs/swagger';
import { SubscriberTokensRequirement } from '@novu/application-generic';
import { IntegrationRepository } from '@novu/dal';
import {
  ChatProviderIdEnum,
  ConnectionMode,
  MessageActionStatusEnum,
  PreferenceLevelEnum,
  UserSessionData,
} from '@novu/shared';
import type { Request } from 'express';
import { ListChannelConnectionsQueryDto } from '../channel-connections/dtos/list-channel-connections-query.dto';
import {
  canCallerManageChannelConnection,
  hasSharedConnectionsScope,
} from '../channel-connections/usecases/channel-connection.utils';
import { DeleteChannelConnectionCommand } from '../channel-connections/usecases/delete-channel-connection/delete-channel-connection.command';
import { DeleteChannelConnection } from '../channel-connections/usecases/delete-channel-connection/delete-channel-connection.usecase';
import { GetChannelConnectionCommand } from '../channel-connections/usecases/get-channel-connection/get-channel-connection.command';
import { GetChannelConnection } from '../channel-connections/usecases/get-channel-connection/get-channel-connection.usecase';
import { ListChannelConnectionsCommand } from '../channel-connections/usecases/list-channel-connections/list-channel-connections.command';
import { ListChannelConnections } from '../channel-connections/usecases/list-channel-connections/list-channel-connections.usecase';
import { ListChannelEndpointsQueryDto } from '../channel-endpoints/dtos/list-channel-endpoints-query.dto';
import { DeleteChannelEndpointCommand } from '../channel-endpoints/usecases/delete-channel-endpoint/delete-channel-endpoint.command';
import { DeleteChannelEndpoint } from '../channel-endpoints/usecases/delete-channel-endpoint/delete-channel-endpoint.usecase';
import { GetChannelEndpointCommand } from '../channel-endpoints/usecases/get-channel-endpoint/get-channel-endpoint.command';
import { GetChannelEndpoint } from '../channel-endpoints/usecases/get-channel-endpoint/get-channel-endpoint.usecase';
import { ListChannelEndpointsCommand } from '../channel-endpoints/usecases/list-channel-endpoints/list-channel-endpoints.command';
import { ListChannelEndpoints } from '../channel-endpoints/usecases/list-channel-endpoints/list-channel-endpoints.usecase';
import { TriggerEventResponseDto } from '../events/dtos/trigger-event-response.dto';
import { GenerateChatOAuthUrlResponseDto } from '../integrations/dtos/generate-chat-oauth-url-response.dto';
import { GenerateConnectOauthUrlRequestDto } from '../integrations/dtos/generate-connect-oauth-url-request.dto';
import { GenerateLinkUserOauthUrlRequestDto } from '../integrations/dtos/generate-link-user-oauth-url-request.dto';
import { LinkChannelEndpointResponseDto } from '../integrations/dtos/link-channel-endpoint-response.dto';
import { GenerateConnectOauthUrlCommand } from '../integrations/usecases/generate-chat-oath-url/generate-connect-oauth-url.command';
import { GenerateConnectOauthUrl } from '../integrations/usecases/generate-chat-oath-url/generate-connect-oauth-url.usecase';
import { GenerateLinkUserOauthUrlCommand } from '../integrations/usecases/generate-chat-oath-url/generate-link-user-oauth-url.command';
import { GenerateLinkUserOauthUrl } from '../integrations/usecases/generate-chat-oath-url/generate-link-user-oauth-url.usecase';
import { ExcludeFromIdempotency } from '../shared/framework/exclude-from-idempotency';
import { ApiCommonResponses } from '../shared/framework/response.decorator';
import { KeylessAccessible } from '../shared/framework/swagger/keyless.security';
import { SubscriberSession } from '../shared/framework/user.decorator';
import type { WithAccessLogFacts } from '../shared/middleware/access-log-facts';
import { RequestWithReqId } from '../shared/middleware/request-id.middleware';
import { getClientIp } from '../shared/utils/client-ip';
import {
  GetSubscriberGlobalPreference,
  GetSubscriberGlobalPreferenceCommand,
} from '../subscribers/usecases/get-subscriber-global-preference';
import { IssueTelegramSubscriberLinkCommand } from '../telegram-linking/issue-telegram-subscriber-link/issue-telegram-subscriber-link.command';
import { IssueTelegramSubscriberLink } from '../telegram-linking/issue-telegram-subscriber-link/issue-telegram-subscriber-link.usecase';
import { ActionTypeRequestDto } from './dtos/action-type-request.dto';
import { BulkUpdatePreferencesRequestDto } from './dtos/bulk-update-preferences-request.dto';
import { GetChannelConnectionQueryDto } from './dtos/get-channel-connection-query.dto';
import { GetNotificationsCountRequestDto } from './dtos/get-notifications-count-request.dto';
import { GetNotificationsCountResponseDto } from './dtos/get-notifications-count-response.dto';
import { GetNotificationsRequestDto } from './dtos/get-notifications-request.dto';
import { GetNotificationsResponseDto } from './dtos/get-notifications-response.dto';
import { GetPreferencesRequestDto } from './dtos/get-preferences-request.dto';
import { GetPreferencesResponseDto } from './dtos/get-preferences-response.dto';
import {
  InboxChannelConnectionResponseDto,
  InboxListChannelConnectionsResponseDto,
} from './dtos/inbox-channel-connection-response.dto';
import { InboxListChannelEndpointsResponseDto } from './dtos/inbox-channel-endpoint-response.dto';
import { mapChannelConnectionToInboxDto, mapChannelEndpointToInboxDto } from './dtos/inbox-dto.mapper';
import { InboxNotificationDto } from './dtos/inbox-notification.dto';
import { InboxTriggerEventRequestDto } from './dtos/inbox-trigger-event-request.dto';
import { InboxLinkChannelEndpointRequestDto } from './dtos/link-channel-endpoint-request.dto';
import { MarkNotificationsAsSeenRequestDto } from './dtos/mark-notifications-as-seen-request.dto';
import { ReportInboxThemeRequestDto } from './dtos/report-inbox-theme-request.dto';
import { SnoozeNotificationRequestDto } from './dtos/snooze-notification-request.dto';
import { SubscriberSessionRequestDto } from './dtos/subscriber-session-request.dto';
import { SubscriberSessionResponseDto } from './dtos/subscriber-session-response.dto';
import { UpdateAllNotificationsRequestDto } from './dtos/update-all-notifications-request.dto';
import { UpdatePreferencesRequestDto } from './dtos/update-preferences-request.dto';
import { ContextCompatibilityInterceptor } from './interceptors/context-compatibility.interceptor';
import { BulkUpdatePreferencesCommand } from './usecases/bulk-update-preferences/bulk-update-preferences.command';
import { BulkUpdatePreferences } from './usecases/bulk-update-preferences/bulk-update-preferences.usecase';
import { DeleteAllNotificationsCommand } from './usecases/delete-all-notifications/delete-all-notifications.command';
import { DeleteAllNotifications } from './usecases/delete-all-notifications/delete-all-notifications.usecase';
import { DeleteNotificationCommand } from './usecases/delete-notification/delete-notification.command';
import { DeleteNotification } from './usecases/delete-notification/delete-notification.usecase';
import { GetInboxPreferencesCommand } from './usecases/get-inbox-preferences/get-inbox-preferences.command';
import { GetInboxPreferences } from './usecases/get-inbox-preferences/get-inbox-preferences.usecase';
import { GetNotificationsCommand } from './usecases/get-notifications/get-notifications.command';
import { GetNotifications } from './usecases/get-notifications/get-notifications.usecase';
import { MarkNotificationAsCommand } from './usecases/mark-notification-as/mark-notification-as.command';
import { MarkNotificationAs } from './usecases/mark-notification-as/mark-notification-as.usecase';
import { MarkNotificationsAsSeenCommand } from './usecases/mark-notifications-as-seen/mark-notifications-as-seen.command';
import { MarkNotificationsAsSeen } from './usecases/mark-notifications-as-seen/mark-notifications-as-seen.usecase';
import { NotificationsCountCommand } from './usecases/notifications-count/notifications-count.command';
import { NotificationsCount } from './usecases/notifications-count/notifications-count.usecase';
import { ReportInboxThemeCommand } from './usecases/report-inbox-theme/report-inbox-theme.command';
import { ReportInboxTheme } from './usecases/report-inbox-theme/report-inbox-theme.usecase';
import { SessionCommand } from './usecases/session/session.command';
import { Session } from './usecases/session/session.usecase';
import { SnoozeNotificationCommand } from './usecases/snooze-notification/snooze-notification.command';
import { SnoozeNotification } from './usecases/snooze-notification/snooze-notification.usecase';
import { TriggerKeylessEventCommand } from './usecases/trigger-keyless-event/trigger-keyless-event.command';
import { TriggerKeylessEvent } from './usecases/trigger-keyless-event/trigger-keyless-event.usecase';
import { UnsnoozeNotificationCommand } from './usecases/unsnooze-notification/unsnooze-notification.command';
import { UnsnoozeNotification } from './usecases/unsnooze-notification/unsnooze-notification.usecase';
import { UpdateAllNotificationsCommand } from './usecases/update-all-notifications/update-all-notifications.command';
import { UpdateAllNotifications } from './usecases/update-all-notifications/update-all-notifications.usecase';
import { UpdateNotificationActionCommand } from './usecases/update-notification-action/update-notification-action.command';
import { UpdateNotificationAction } from './usecases/update-notification-action/update-notification-action.usecase';
import { UpdatePreferencesCommand } from './usecases/update-preferences/update-preferences.command';
import { UpdatePreferences } from './usecases/update-preferences/update-preferences.usecase';
import { InboxSessionAccessFacts } from './utils/inbox-session-access-facts';
import { sessionConnectContext } from './utils/session-connect-context';
import {
  stripHiddenChannelsFromInboxPreference,
  stripHiddenPreferenceChannels,
} from './utils/strip-hidden-preference-channels';
import type { InboxPreference } from './utils/types';

@ApiCommonResponses()
@Controller('/inbox')
@ApiExcludeController()
@ExcludeFromIdempotency()
export class InboxController {
  constructor(
    private initializeSessionUsecase: Session,
    private getNotificationsUsecase: GetNotifications,
    private notificationsCountUsecase: NotificationsCount,
    private markNotificationAsUsecase: MarkNotificationAs,
    private updateNotificationActionUsecase: UpdateNotificationAction,
    private updateAllNotifications: UpdateAllNotifications,
    private getInboxPreferencesUsecase: GetInboxPreferences,
    private updatePreferencesUsecase: UpdatePreferences,
    private bulkUpdatePreferencesUsecase: BulkUpdatePreferences,
    private snoozeNotificationUsecase: SnoozeNotification,
    private unsnoozeNotificationUsecase: UnsnoozeNotification,
    private markNotificationsAsSeenUsecase: MarkNotificationsAsSeen,
    private triggerKeylessEventUsecase: TriggerKeylessEvent,
    private getSubscriberGlobalPreference: GetSubscriberGlobalPreference,
    private deleteNotificationUsecase: DeleteNotification,
    private deleteAllNotificationsUsecase: DeleteAllNotifications,
    private listChannelConnectionsUsecase: ListChannelConnections,
    private getChannelConnectionUsecase: GetChannelConnection,
    private deleteChannelConnectionUsecase: DeleteChannelConnection,
    private listChannelEndpointsUsecase: ListChannelEndpoints,
    private getChannelEndpointUsecase: GetChannelEndpoint,
    private deleteChannelEndpointUsecase: DeleteChannelEndpoint,
    private generateConnectOauthUrlUsecase: GenerateConnectOauthUrl,
    private generateLinkUserOauthUrlUsecase: GenerateLinkUserOauthUrl,
    private issueTelegramSubscriberLinkUsecase: IssueTelegramSubscriberLink,
    private integrationRepository: IntegrationRepository,
    private subscriberTokensRequirement: SubscriberTokensRequirement,
    private reportInboxThemeUsecase: ReportInboxTheme
  ) {}

  @KeylessAccessible()
  @Post('/session')
  async sessionInitialize(
    @Body() body: SubscriberSessionRequestDto,
    @Headers('origin') origin: string,
    @Headers('novu-client-version') clientVersion: string,
    @Req() request: Request & WithAccessLogFacts
  ): Promise<SubscriberSessionResponseDto> {
    const facts = new InboxSessionAccessFacts(body, clientVersion);
    try {
      return await this.initializeSessionUsecase.execute(
        SessionCommand.create({
          requestData: body,
          origin,
          clientIp: getClientIp(request),
          clientVersion,
        }),
        facts.report
      );
    } catch (error) {
      facts.refused(error);
      throw error;
    } finally {
      request.accessLogFacts = facts.toAccessLogFacts();
    }
  }

  /** The Inbox calls this only when its session said `reportTheme`: see `ReportInboxTheme`. */
  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/session/theme')
  @HttpCode(HttpStatus.NO_CONTENT)
  async reportInboxTheme(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: ReportInboxThemeRequestDto
  ): Promise<void> {
    await this.reportInboxThemeUsecase.execute(
      ReportInboxThemeCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        variables: body.variables,
        fontFamily: body.fontFamily,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Get('/notifications')
  async getNotifications(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Query() query: GetNotificationsRequestDto
  ): Promise<GetNotificationsResponseDto> {
    return await this.getNotificationsUsecase.execute(
      GetNotificationsCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        subscriber: subscriberSession,
        limit: query.limit,
        offset: query.offset,
        after: query.after,
        tags: query.tags,
        read: query.read,
        archived: query.archived,
        snoozed: query.snoozed,
        seen: query.seen,
        data: query.data,
        severity: query.severity,
        createdGte: query.createdGte,
        createdLte: query.createdLte,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Get('/notifications/count')
  async getNotificationsCount(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Query() query: GetNotificationsCountRequestDto
  ): Promise<GetNotificationsCountResponseDto> {
    const res = await this.notificationsCountUsecase.execute(
      NotificationsCountCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        filters: query.filters,
        subscriber: subscriberSession,
      })
    );

    return res;
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Get('/preferences')
  async getAllPreferences(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Query() query: GetPreferencesRequestDto
  ): Promise<GetPreferencesResponseDto[]> {
    return await this.getInboxPreferencesUsecase.execute(
      GetInboxPreferencesCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        tags: query.tags,
        severity: query.severity,
        criticality: query.criticality,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Get('/preferences/global')
  async getSchedule(@SubscriberSession() subscriberSession: SubscriberSession): Promise<InboxPreference> {
    const globalPreference = await this.getSubscriberGlobalPreference.execute(
      GetSubscriberGlobalPreferenceCommand.create({
        organizationId: subscriberSession._organizationId,
        environmentId: subscriberSession._environmentId,
        subscriberId: subscriberSession.subscriberId,
        contextKeys: subscriberSession.contextKeys,
        includeInactiveChannels: false,
        subscriber: subscriberSession,
      })
    );

    return {
      level: PreferenceLevelEnum.GLOBAL,
      ...globalPreference.preference,
      channels: stripHiddenPreferenceChannels(globalPreference.preference.channels),
    };
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/notifications/:id/read')
  async markNotificationAsRead(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string
  ): Promise<InboxNotificationDto> {
    return await this.markNotificationAsUsecase.execute(
      MarkNotificationAsCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
        read: true,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/notifications/:id/unread')
  async markNotificationAsUnread(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string
  ): Promise<InboxNotificationDto> {
    return await this.markNotificationAsUsecase.execute(
      MarkNotificationAsCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
        read: false,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/notifications/:id/archive')
  async markNotificationAsArchived(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string
  ): Promise<InboxNotificationDto> {
    return await this.markNotificationAsUsecase.execute(
      MarkNotificationAsCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
        archived: true,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/notifications/:id/unarchive')
  async markNotificationAsUnarchived(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string
  ): Promise<InboxNotificationDto> {
    return await this.markNotificationAsUsecase.execute(
      MarkNotificationAsCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
        archived: false,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/notifications/:id/snooze')
  async snoozeNotification(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string,
    @Body() body: SnoozeNotificationRequestDto
  ): Promise<InboxNotificationDto> {
    return await this.snoozeNotificationUsecase.execute(
      SnoozeNotificationCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
        snoozeUntil: body.snoozeUntil,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/notifications/:id/unsnooze')
  async unsnoozeNotification(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string
  ): Promise<InboxNotificationDto> {
    return await this.unsnoozeNotificationUsecase.execute(
      UnsnoozeNotificationCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Delete('/notifications/:id/delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteNotification(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string
  ): Promise<void> {
    await this.deleteNotificationUsecase.execute(
      DeleteNotificationCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/notifications/:id/complete')
  async completeAction(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string,
    @Body() body: ActionTypeRequestDto
  ): Promise<InboxNotificationDto> {
    return await this.updateNotificationActionUsecase.execute(
      UpdateNotificationActionCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
        actionType: body.actionType,
        actionStatus: MessageActionStatusEnum.DONE,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/notifications/:id/revert')
  async revertAction(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('id') notificationId: string,
    @Body() body: ActionTypeRequestDto
  ): Promise<InboxNotificationDto> {
    return await this.updateNotificationActionUsecase.execute(
      UpdateNotificationActionCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationId,
        actionType: body.actionType,
        actionStatus: MessageActionStatusEnum.PENDING,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/preferences')
  async updateGlobalPreference(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: UpdatePreferencesRequestDto
  ): Promise<InboxPreference> {
    const preference = await this.updatePreferencesUsecase.execute(
      UpdatePreferencesCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        level: PreferenceLevelEnum.GLOBAL,
        chat: body.chat,
        email: body.email,
        in_app: body.in_app,
        push: body.push,
        sms: body.sms,
        schedule: body.schedule,
        includeInactiveChannels: false,
      })
    );

    return stripHiddenChannelsFromInboxPreference(preference);
  }

  /**
   * IMPORTANT: Make sure this endpoint route is defined before the single workflow preference update endpoint
   * "PATCH /preferences/:workflowIdOrIdentifier", otherwise, the single workflow preference update endpoint will be triggered instead
   */
  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/preferences/bulk')
  async bulkUpdateWorkflowPreferences(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: BulkUpdatePreferencesRequestDto
  ): Promise<InboxPreference[]> {
    const preferences = await this.bulkUpdatePreferencesUsecase.execute(
      BulkUpdatePreferencesCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        preferences: body.preferences,
      })
    );

    return preferences.map(stripHiddenChannelsFromInboxPreference);
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Patch('/preferences/:workflowIdOrIdentifier')
  async updateWorkflowPreference(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('workflowIdOrIdentifier') workflowIdOrIdentifier: string,
    @Body() body: UpdatePreferencesRequestDto
  ): Promise<InboxPreference> {
    const preference = await this.updatePreferencesUsecase.execute(
      UpdatePreferencesCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        level: PreferenceLevelEnum.TEMPLATE,
        all: {
          ...(body.enabled !== undefined && { enabled: body.enabled }),
          ...(body.condition !== undefined && { condition: body.condition }),
        },
        chat: body.chat,
        email: body.email,
        in_app: body.in_app,
        push: body.push,
        sms: body.sms,
        schedule: body.schedule,
        workflowIdOrIdentifier,
        includeInactiveChannels: false,
      })
    );

    return stripHiddenChannelsFromInboxPreference(preference);
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @UseInterceptors(ContextCompatibilityInterceptor)
  @Patch('/subscriptions/:subscriptionIdentifier/preferences/:workflowIdOrIdentifier')
  async updateSubscriptionWorkflowPreference(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('subscriptionIdentifier') subscriptionIdentifier: string,
    @Param('workflowIdOrIdentifier') workflowIdOrIdentifier: string,
    @Body() body: UpdatePreferencesRequestDto
  ): Promise<InboxPreference> {
    const preference = await this.updatePreferencesUsecase.execute(
      UpdatePreferencesCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        level: PreferenceLevelEnum.TEMPLATE,
        subscriptionIdentifier,
        all: {
          ...(body.enabled !== undefined && { enabled: body.enabled }),
          ...(body.condition !== undefined && { condition: body.condition }),
        },
        chat: body.chat,
        email: body.email,
        in_app: body.in_app,
        push: body.push,
        sms: body.sms,
        schedule: body.schedule,
        workflowIdOrIdentifier,
        includeInactiveChannels: false,
      })
    );

    return stripHiddenChannelsFromInboxPreference(preference);
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/notifications/seen')
  @HttpCode(HttpStatus.NO_CONTENT)
  async markNotificationsAsSeen(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: MarkNotificationsAsSeenRequestDto
  ): Promise<void> {
    await this.markNotificationsAsSeenUsecase.execute(
      MarkNotificationsAsSeenCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        notificationIds: body.notificationIds,
        tags: body.tags,
        data: body.data,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/notifications/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  async markAllAsRead(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: UpdateAllNotificationsRequestDto
  ): Promise<void> {
    await this.updateAllNotifications.execute(
      UpdateAllNotificationsCommand.create({
        environmentId: subscriberSession._environmentId,
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        contextKeys: subscriberSession.contextKeys,
        from: {
          tags: body.tags,
          data: body.data,
        },
        to: {
          read: true,
        },
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/notifications/archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  async markAllAsArchived(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: UpdateAllNotificationsRequestDto
  ): Promise<void> {
    await this.updateAllNotifications.execute(
      UpdateAllNotificationsCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        from: {
          tags: body.tags,
          data: body.data,
        },
        to: {
          archived: true,
        },
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/notifications/read-archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  async markAllAsReadArchived(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: UpdateAllNotificationsRequestDto
  ): Promise<void> {
    await this.updateAllNotifications.execute(
      UpdateAllNotificationsCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        from: {
          tags: body.tags,
          read: true,
          data: body.data,
        },
        to: {
          archived: true,
        },
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/notifications/delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAllNotifications(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: UpdateAllNotificationsRequestDto
  ): Promise<void> {
    await this.deleteAllNotificationsUsecase.execute(
      DeleteAllNotificationsCommand.create({
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        environmentId: subscriberSession._environmentId,
        contextKeys: subscriberSession.contextKeys,
        filters: {
          tags: body.tags,
          data: body.data,
        },
      })
    );
  }

  /**
   * Triggers the keyless / demo "hello-world" workflow for the authenticated
   * subscriber. The endpoint is intentionally restricted: an inbox subscriber
   * JWT can only fire the keyless demo workflow, only target itself as the
   * recipient, and only when the caller belongs to a keyless environment. Any
   * attempt to trigger a different workflow id, target another recipient, or
   * call from a non-keyless environment is rejected to prevent privilege
   * escalation. The actual validation lives in `TriggerKeylessEvent`.
   *
   * Uses `InboxTriggerEventRequestDto` (a minimal, inbox-only DTO) instead of
   * the full `TriggerEventRequestDto` so subscriber-controlled fields such as
   * `bridgeUrl`, `controls`, `overrides`, `actor`, `tenant`, `transactionId`
   * and `context` cannot reach this route. The per-route `ValidationPipe` with
   * `whitelist: true` actively strips any extra fields before the handler runs
   * so a subscriber JWT can never drive signed outbound bridge requests.
   */
  @KeylessAccessible()
  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/events')
  async keylessEvents(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidUnknownValues: false }))
    body: InboxTriggerEventRequestDto,
    @Req() req: RequestWithReqId
  ): Promise<TriggerEventResponseDto> {
    return this.triggerKeylessEventUsecase.execute(
      TriggerKeylessEventCommand.create({
        environmentId: subscriberSession._environmentId,
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        contextKeys: subscriberSession.contextKeys,
        workflowIdentifier: body.name,
        recipient: body.to,
        payload: body.payload,
        requestId: req._nvRequestId,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Get('/channel-connections')
  async listChannelConnections(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Query() query: ListChannelConnectionsQueryDto
  ): Promise<InboxListChannelConnectionsResponseDto> {
    const result = await this.listChannelConnectionsUsecase.execute(
      ListChannelConnectionsCommand.create({
        user: {
          environmentId: subscriberSession._environmentId,
          organizationId: subscriberSession._organizationId,
        } as UserSessionData,
        subscriberId: subscriberSession.subscriberId,
        connectionMode: query.connectionMode,
        limit: query.limit || 10,
        after: query.after,
        before: query.before,
        orderDirection: query.orderDirection,
        orderBy: query.orderBy || 'createdAt',
        includeCursor: query.includeCursor,
        contextKeys: subscriberSession.contextKeys,
        channel: query.channel,
        providerId: query.providerId,
        integrationIdentifier: query.integrationIdentifier,
      })
    );

    return {
      data: result.data.map(mapChannelConnectionToInboxDto),
      next: result.next ?? null,
      previous: result.previous ?? null,
    };
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Get('/channel-connections/:identifier')
  async getChannelConnection(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('identifier') identifier: string,
    @Query() query: GetChannelConnectionQueryDto
  ): Promise<InboxChannelConnectionResponseDto> {
    const channelConnection = await this.loadChannelConnectionForSubscriber(
      subscriberSession,
      identifier,
      query.connectionMode
    );

    return mapChannelConnectionToInboxDto(channelConnection);
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Delete('/channel-connections/:identifier')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteChannelConnection(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('identifier') identifier: string
  ): Promise<void> {
    const channelConnection = await this.loadChannelConnectionForSubscriber(subscriberSession, identifier);

    /*
     * The lookup also matches shared connections. Only let the caller delete one they own:
     * their own, or a shared one scoped to their exact, non-empty context. Environment-wide
     * shared connections are managed by tenant admins through the INTEGRATION_WRITE API.
     */
    const canDelete = canCallerManageChannelConnection(channelConnection, {
      subscriberId: subscriberSession.subscriberId,
      contextKeys: subscriberSession.contextKeys ?? [],
    });

    if (!canDelete) {
      throw new NotFoundException(`Channel connection not found: ${identifier}`);
    }

    await this.deleteChannelConnectionUsecase.execute(
      DeleteChannelConnectionCommand.create({
        environmentId: subscriberSession._environmentId,
        organizationId: subscriberSession._organizationId,
        identifier,
        channelConnectionId: channelConnection._id,
        canManageSharedConnections: await this.canManageSharedConnections(subscriberSession),
      })
    );
  }

  /**
   * A browser session may create, replace or delete a shared (subscriber-less) connection when its
   * login token carried `channels:shared`, or when the environment does not require tokens.
   */
  private async canManageSharedConnections(session: SubscriberSession): Promise<boolean> {
    if (hasSharedConnectionsScope(session)) {
      return true;
    }

    return !(await this.subscriberTokensRequirement.isRequired({
      organizationId: session._organizationId,
      environmentId: session._environmentId,
    }));
  }

  private async loadChannelConnectionForSubscriber(
    subscriberSession: SubscriberSession,
    identifier: string,
    connectionMode?: ConnectionMode
  ) {
    try {
      return await this.getChannelConnectionUsecase.execute(
        GetChannelConnectionCommand.create({
          environmentId: subscriberSession._environmentId,
          organizationId: subscriberSession._organizationId,
          identifier,
          subscriberId: subscriberSession.subscriberId,
          contextKeys: subscriberSession.contextKeys,
          connectionMode,
        })
      );
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new NotFoundException(`Channel connection not found: ${identifier}`);
      }
      throw error;
    }
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Get('/channel-endpoints')
  async listChannelEndpoints(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Query() query: ListChannelEndpointsQueryDto
  ): Promise<InboxListChannelEndpointsResponseDto> {
    const result = await this.listChannelEndpointsUsecase.execute(
      ListChannelEndpointsCommand.create({
        user: {
          environmentId: subscriberSession._environmentId,
          organizationId: subscriberSession._organizationId,
        } as UserSessionData,
        subscriberId: subscriberSession.subscriberId,
        limit: query.limit || 10,
        after: query.after,
        before: query.before,
        orderDirection: query.orderDirection,
        orderBy: query.orderBy || 'createdAt',
        includeCursor: query.includeCursor,
        contextKeys: subscriberSession.contextKeys,
        channel: query.channel,
        providerId: query.providerId,
        integrationIdentifier: query.integrationIdentifier,
        connectionIdentifier: query.connectionIdentifier,
      })
    );

    return {
      data: result.data.map(mapChannelEndpointToInboxDto),
      next: result.next ?? null,
      previous: result.previous ?? null,
    };
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Delete('/channel-endpoints/:identifier')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteChannelEndpoint(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Param('identifier') identifier: string
  ): Promise<void> {
    try {
      await this.getChannelEndpointUsecase.execute(
        GetChannelEndpointCommand.create({
          environmentId: subscriberSession._environmentId,
          organizationId: subscriberSession._organizationId,
          identifier,
          subscriberId: subscriberSession.subscriberId,
          contextKeys: subscriberSession.contextKeys,
        })
      );
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new NotFoundException(`Channel endpoint not found: ${identifier}`);
      }
      throw error;
    }

    await this.deleteChannelEndpointUsecase.execute(
      DeleteChannelEndpointCommand.create({
        environmentId: subscriberSession._environmentId,
        organizationId: subscriberSession._organizationId,
        identifier,
      })
    );
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/channel-connections/oauth')
  async generateConnectOAuthUrl(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: GenerateConnectOauthUrlRequestDto
  ): Promise<GenerateChatOAuthUrlResponseDto> {
    const url = await this.generateConnectOauthUrlUsecase.execute(
      GenerateConnectOauthUrlCommand.create({
        ...sessionConnectContext(subscriberSession, body),
        environmentId: subscriberSession._environmentId,
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        integrationIdentifier: body.integrationIdentifier,
        connectionIdentifier: body.connectionIdentifier,
        scope: body.scope,
        connectionMode: body.connectionMode,
        autoLinkUser: body.autoLinkUser,
        canManageSharedConnections: await this.canManageSharedConnections(subscriberSession),
      })
    );

    return { url };
  }

  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/channel-endpoints/oauth')
  async generateLinkUserOAuthUrl(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: GenerateLinkUserOauthUrlRequestDto
  ): Promise<GenerateChatOAuthUrlResponseDto> {
    const url = await this.generateLinkUserOauthUrlUsecase.execute(
      GenerateLinkUserOauthUrlCommand.create({
        ...sessionConnectContext(subscriberSession, body),
        environmentId: subscriberSession._environmentId,
        organizationId: subscriberSession._organizationId,
        subscriberId: subscriberSession.subscriberId,
        integrationIdentifier: body.integrationIdentifier,
        connectionIdentifier: body.connectionIdentifier,
        userScope: body.userScope,
      })
    );

    return { url };
  }

  /**
   * Subscriber-JWT twin of `POST /v1/integrations/channel-endpoints/link`.
   * Returns a provider-specific URL the subscriber opens to link their chat
   * identity. The subscriber is resolved from the session token. Context follows
   * the same trust model as inbox OAuth connect/link-user. Telegram returns a
   * `t.me` deep link.
   */
  @UseGuards(AuthGuard('subscriberJwt'))
  @Post('/channel-endpoints/link')
  @HttpCode(HttpStatus.OK)
  async linkChannelEndpoint(
    @SubscriberSession() subscriberSession: SubscriberSession,
    @Body() body: InboxLinkChannelEndpointRequestDto
  ): Promise<LinkChannelEndpointResponseDto> {
    const integration = await this.integrationRepository.findOne(
      {
        identifier: body.integrationIdentifier,
        _environmentId: subscriberSession._environmentId,
        _organizationId: subscriberSession._organizationId,
      },
      '_id providerId'
    );

    if (!integration) {
      throw new NotFoundException(`Integration ${body.integrationIdentifier} not found`);
    }

    const providerId = integration.providerId as ChatProviderIdEnum;

    switch (providerId) {
      case ChatProviderIdEnum.Telegram: {
        const result = await this.issueTelegramSubscriberLinkUsecase.execute(
          IssueTelegramSubscriberLinkCommand.create({
            ...sessionConnectContext(subscriberSession, body),
            environmentId: subscriberSession._environmentId,
            organizationId: subscriberSession._organizationId,
            integrationIdentifier: body.integrationIdentifier,
            subscriberId: subscriberSession.subscriberId,
          })
        );

        return {
          url: result.deepLinkUrl,
          providerMetadata: {
            botUsername: result.botUsername,
            expiresAt: result.expiresAt,
          },
        };
      }
      default:
        throw new BadRequestException(
          `Provider "${providerId}" does not support subscriber chat linking via this endpoint.`
        );
    }
  }
}
