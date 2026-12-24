import {
  BadRequestException,
  Body,
  ClassSerializerInterceptor,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  NoCustomerData,
  RedactionInterceptor,
  type RedactionPolicy,
  type RedactionRequest,
  RequirePermissions,
  SensitiveResource,
} from '@novu/application-generic';
import type { AgentLook } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  ApiRateLimitCategoryEnum,
  DataClassEnum,
  NOVU_ANALYTICS_SOURCE_HEADER,
  PermissionsEnum,
  UserSessionData,
} from '@novu/shared';
import { AgentInboxAddressService } from '../agents/email/novu-email/agent-inbox-address.service';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../auth/framework/external-api.decorator';
import { ThrottlerCategory } from '../rate-limiting/guards';
import { KeylessAccessible } from '../shared/framework/swagger/keyless.security';
import { UserSession } from '../shared/framework/user.decorator';
import { isResolvedKeylessAuthScheme } from '../shared/utils/auth.utils';
import { CreateInteractionRequestDto } from './dtos/create-interaction-request.dto';
import {
  CheckInboxAddressQueryDto,
  type CheckInboxAddressResponseDto,
  HumanAgentQueryDto,
  HumanAgentResponseDto,
  SendHumanTestEmailRequestDto,
  type SendHumanTestEmailResponseDto,
  UpdateHumanAgentRequestDto,
} from './dtos/human-agent.dto';
import { ShowHumanAgentCardResponseDto } from './dtos/human-agent-card-shown.dto';
import {
  CreateHumanInviteRequestDto,
  CreateHumanInviteResponseDto,
  RequestAddressVerificationDto,
  RequestAddressVerificationResponseDto,
} from './dtos/human-invite.dto';
import type { HumanMessageUsageResponseDto } from './dtos/human-message-usage.dto';
import {
  ChangeOperatorEmailRequestDto,
  SetOperatorDefaultChannelRequestDto,
  SetOperatorDefaultChannelResponseDto,
} from './dtos/human-operator-contact.dto';
import { InteractionResponseDto } from './dtos/interaction-response.dto';
import {
  InteractionResponseDtoRedactor,
  ListInteractionsResponseRedactor,
} from './dtos/interaction-response.dto.redactor';
import type { KeylessClaimTokenResponseDto } from './dtos/keyless-claim-token.dto';
import {
  ListContactsQueryDto,
  ListContactsResponseDto,
  RemoveContactResponseDto,
  UpdateContactRequestDto,
  type UpdateContactResponseDto,
} from './dtos/list-contacts.dto';
import {
  GetContactResultRedactor,
  ListContactsResponseDtoRedactor,
  UpdateContactResponseDtoRedactor,
} from './dtos/list-contacts.dto.redactor';
import { ListInteractionsQueryDto } from './dtos/list-interactions-query.dto';
import {
  HumanOperatorResponseDto,
  SetupHumanRelayRequestDto,
  SetupHumanRelayResponseDto,
} from './dtos/setup-human-relay.dto';
import { HumanAgentPausedGuard } from './guards/human-agent-paused.guard';
import { assertFromHumanDashboard, carriesHumanDashboardSecret } from './guards/human-dashboard-secret.guard';
import { readAnalyticsSource } from './services/agent-inbox-analytics';
import { AgentInboxFeaturesService } from './services/agent-inbox-features.service';
import { lookToMake } from './services/agent-look';
import {
  AGENT_PICTURE_FIELD,
  AGENT_PICTURE_MAX_BYTES,
  HumanAgentPictureService,
} from './services/human-agent-picture.service';
import {
  AGENT_INBOX_HOST_HEADER,
  AGENT_INBOX_VIA_HEADER,
  GENERAL_HOST,
  HumanHostStatusService,
  readHostId,
  readHostVia,
} from './services/human-host-status.service';
import { HumanMessageQuotaService } from './services/human-message-quota.service';
import { HumanOperatorService } from './services/human-operator.service';
import { CancelInteractionCommand } from './usecases/cancel-interaction/cancel-interaction.command';
import { CancelInteraction } from './usecases/cancel-interaction/cancel-interaction.usecase';
import { ChangeOperatorEmailCommand } from './usecases/change-operator-email/change-operator-email.command';
import { ChangeOperatorEmail } from './usecases/change-operator-email/change-operator-email.usecase';
import { CreateHumanInviteCommand } from './usecases/create-human-invite/create-human-invite.command';
import { CreateHumanInvite } from './usecases/create-human-invite/create-human-invite.usecase';
import { CreateInteractionCommand } from './usecases/create-interaction/create-interaction.command';
import { CreateInteraction } from './usecases/create-interaction/create-interaction.usecase';
import { DeleteHumanAgentCommand } from './usecases/delete-human-agent/delete-human-agent.command';
import { DeleteHumanAgent } from './usecases/delete-human-agent/delete-human-agent.usecase';
import { GetContactCommand } from './usecases/get-contact/get-contact.command';
import { GetContact, type GetContactResult } from './usecases/get-contact/get-contact.usecase';
import { GetInteractionCommand } from './usecases/get-interaction/get-interaction.command';
import { GetInteraction } from './usecases/get-interaction/get-interaction.usecase';
import { GetKeylessClaimTokenCommand } from './usecases/get-keyless-claim-token/get-keyless-claim-token.command';
import { GetKeylessClaimToken } from './usecases/get-keyless-claim-token/get-keyless-claim-token.usecase';
import { ListContactsCommand } from './usecases/list-contacts/list-contacts.command';
import { ListContacts } from './usecases/list-contacts/list-contacts.usecase';
import { ListInteractionsCommand } from './usecases/list-interactions/list-interactions.command';
import { ListInteractions } from './usecases/list-interactions/list-interactions.usecase';
import { RemoveContactCommand } from './usecases/remove-contact/remove-contact.command';
import { RemoveContact } from './usecases/remove-contact/remove-contact.usecase';
import { RequestAddressVerificationCommand } from './usecases/request-address-verification/request-address-verification.command';
import { RequestAddressVerification } from './usecases/request-address-verification/request-address-verification.usecase';
import { SendHumanTestEmailCommand } from './usecases/send-human-test-email/send-human-test-email.command';
import { SendHumanTestEmail } from './usecases/send-human-test-email/send-human-test-email.usecase';
import { SetOperatorDefaultChannelCommand } from './usecases/set-operator-default-channel/set-operator-default-channel.command';
import { SetOperatorDefaultChannel } from './usecases/set-operator-default-channel/set-operator-default-channel.usecase';
import { SetupHumanRelayCommand } from './usecases/setup-human-relay/setup-human-relay.command';
import {
  DEFAULT_HUMAN_RELAY_IDENTIFIER,
  SetupHumanRelay,
} from './usecases/setup-human-relay/setup-human-relay.usecase';
import { ShowHumanAgentCardCommand } from './usecases/show-human-agent-card/show-human-agent-card.command';
import { ShowHumanAgentCard } from './usecases/show-human-agent-card/show-human-agent-card.usecase';
import { UpdateContactCommand } from './usecases/update-contact/update-contact.command';
import { UpdateContact } from './usecases/update-contact/update-contact.usecase';
import { UpdateHumanAgentCommand } from './usecases/update-human-agent/update-human-agent.command';
import { UpdateHumanAgent } from './usecases/update-human-agent/update-human-agent.usecase';

@ThrottlerCategory(ApiRateLimitCategoryEnum.TRIGGER)
@Controller('/human')
@UseInterceptors(ClassSerializerInterceptor)
@ApiExcludeController()
@RequireAuthentication()
export class HumanInteractionsController {
  constructor(
    private readonly createInteractionUsecase: CreateInteraction,
    private readonly getInteractionUsecase: GetInteraction,
    private readonly listInteractionsUsecase: ListInteractions,
    private readonly cancelInteractionUsecase: CancelInteraction,
    private readonly setupHumanRelayUsecase: SetupHumanRelay,
    private readonly listContactsUsecase: ListContacts,
    private readonly getContactUsecase: GetContact,
    private readonly removeContactUsecase: RemoveContact,
    private readonly createHumanInviteUsecase: CreateHumanInvite,
    private readonly requestAddressVerificationUsecase: RequestAddressVerification,
    private readonly getKeylessClaimTokenUsecase: GetKeylessClaimToken,
    private readonly humanOperator: HumanOperatorService,
    private readonly updateHumanAgentUsecase: UpdateHumanAgent,
    private readonly deleteHumanAgentUsecase: DeleteHumanAgent,
    private readonly humanAgentPicture: HumanAgentPictureService,
    private readonly setOperatorDefaultChannelUsecase: SetOperatorDefaultChannel,
    private readonly changeOperatorEmailUsecase: ChangeOperatorEmail,
    private readonly sendHumanTestEmailUsecase: SendHumanTestEmail,
    private readonly inboxAddresses: AgentInboxAddressService,
    private readonly hostStatus: HumanHostStatusService,
    private readonly updateContactUsecase: UpdateContact,
    private readonly showHumanAgentCardUsecase: ShowHumanAgentCard,
    private readonly agentInboxFeatures: AgentInboxFeaturesService,
    private readonly messageQuota: HumanMessageQuotaService
  ) {}

  @Post('/interactions')
  @SensitiveResource(InteractionResponseDtoRedactor)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  @UseGuards(HumanAgentPausedGuard)
  createInteraction(
    @UserSession() user: UserSessionData,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidUnknownValues: false }))
    body: CreateInteractionRequestDto,
    @Headers(NOVU_ANALYTICS_SOURCE_HEADER) analyticsSource?: string
  ): Promise<InteractionResponseDto> {
    return this.createInteractionUsecase.execute(
      CreateInteractionCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        kind: body.kind,
        card: body.card,
        to: body.to,
        thread: body.thread,
        anyoneMayAnswer: body.anyoneMayAnswer,
        via: body.via,
        agentIdentifier: body.agentIdentifier,
        from: body.from,
        ttlSeconds: body.ttlSeconds,
        analyticsSource: readAnalyticsSource(analyticsSource),
      })
    );
  }

  @Get('/interactions')
  @SensitiveResource(ListInteractionsResponseRedactor)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  @UseGuards(HumanAgentPausedGuard)
  listInteractions(
    @UserSession() user: UserSessionData,
    @Query() query: ListInteractionsQueryDto
  ): Promise<{ data: InteractionResponseDto[] }> {
    return this.listInteractionsUsecase.execute(
      ListInteractionsCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        status: query.status,
        to: query.to,
        limit: query.limit,
        before: query.before,
      })
    );
  }

  @Get('/interactions/:identifier')
  @SensitiveResource(InteractionResponseDtoRedactor)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  @UseGuards(HumanAgentPausedGuard)
  getInteraction(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string
  ): Promise<InteractionResponseDto> {
    return this.getInteractionUsecase.execute(
      GetInteractionCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        identifier,
      })
    );
  }

  @Post('/interactions/:identifier/cancel')
  @SensitiveResource(InteractionResponseDtoRedactor)
  @HttpCode(HttpStatus.OK)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  @UseGuards(HumanAgentPausedGuard)
  cancelInteraction(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string
  ): Promise<InteractionResponseDto> {
    return this.cancelInteractionUsecase.execute(
      CancelInteractionCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        identifier,
      })
    );
  }

  /**
   * Contacts are the environment's subscribers — the people an agent can
   * address with `--to`. Each one says where the relay agent reaches them
   * (`channels`, `defaultVia`), whether they joined yet (`status`) and the
   * invite link still waiting for them (`invite`).
   */
  @Get('/contacts')
  @SensitiveResource(ListContactsResponseDtoRedactor)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  listContacts(
    @UserSession() user: UserSessionData,
    @Query() query: ListContactsQueryDto,
    @Req() request: RedactionRequest
  ): Promise<ListContactsResponseDto> {
    return this.listContactsUsecase.execute(
      ListContactsCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        limit: query.limit,
        after: query.after,
        subscriberId: query.subscriberId,
        agentIdentifier: query.agentIdentifier,
        includeInviteLinks: mayCreateInvites(user, request.redactionPolicy),
      })
    );
  }

  /**
   * Removes the contact for good: cancels their open interactions, retires their invite links and
   * deletes the subscriber behind them, so they leave the list and agents can't reach them.
   */
  @Delete('/contacts/:subscriberId')
  @NoCustomerData('the removed contact’s subscriber id and how many interactions were canceled')
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  removeContact(
    @UserSession() user: UserSessionData,
    @Param('subscriberId') subscriberId: string
  ): Promise<RemoveContactResponseDto> {
    return this.removeContactUsecase.execute(
      RemoveContactCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        subscriberId,
      })
    );
  }

  @Get('/contacts/:subscriberId')
  @SensitiveResource(GetContactResultRedactor)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  getContact(
    @UserSession() user: UserSessionData,
    @Param('subscriberId') subscriberId: string,
    @Query('agentIdentifier') agentIdentifier?: string
  ): Promise<GetContactResult> {
    return this.getContactUsecase.execute(
      GetContactCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        subscriberId,
        agentIdentifier,
      })
    );
  }

  /**
   * Turns a contact's switches on or off. "Listen to": whether a message from them may start one of the agent's
   * hosts (`agentinbox listen`). "Full access": whether such a message starts it with everything the operator's get,
   * the hosts asking them, not the operator. Only the operator, on the dashboard; a host gets 403 `dashboard_only`.
   * The operator always has both, so their own contact is a 400.
   */
  @Patch('/contacts/:subscriberId')
  @SensitiveResource(UpdateContactResponseDtoRedactor)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  updateContact(
    @UserSession() user: UserSessionData,
    @Param('subscriberId') subscriberId: string,
    @Body() body: UpdateContactRequestDto,
    @Headers() headers: Record<string, unknown>
  ): Promise<UpdateContactResponseDto> {
    assertFromHumanDashboard(
      headers,
      'Only the operator can choose whom the agent listens to, and who has full access, on agentinbox.md.'
    );

    return this.updateContactUsecase.execute(
      UpdateContactCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        subscriberId,
        listenTo: body.listenTo,
        fullAccess: body.fullAccess,
        agentIdentifier: body.agentIdentifier,
      })
    );
  }

  @Post('/verifications')
  @NoCustomerData('the masked address the caller just gave and when its link expires')
  @HttpCode(HttpStatus.OK)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  requestVerification(
    @UserSession() user: UserSessionData,
    @Body() body: RequestAddressVerificationDto
  ): Promise<RequestAddressVerificationResponseDto> {
    return this.requestAddressVerificationUsecase.execute(
      RequestAddressVerificationCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        subscriberId: body.subscriberId,
        via: body.via,
        address: body.address,
        agentIdentifier: body.agentIdentifier,
        firstName: body.firstName,
        lastName: body.lastName,
        setDefaultVia: true,
      })
    );
  }

  /**
   * Whether an Agent Inbox handle is free. Asked while the operator types one. A taken handle comes
   * back with a nearby free one. With no handle, the answer is only the mailbox domain this deployment publishes.
   *
   * It is what a host asks before it makes an agent, so it also says whether that agent can be given a look:
   * the CLI and the MCP server ask for a shape and a colour only then.
   */
  @Get('/inbox-address')
  @NoCustomerData('whether an inbox handle is free and the mailbox domain')
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  async checkInboxAddress(
    @UserSession() user: UserSessionData,
    @Query() query: CheckInboxAddressQueryDto
  ): Promise<CheckInboxAddressResponseDto> {
    const [address, canPickLook] = await Promise.all([
      this.inboxAddresses.check(query.handle, query.email),
      this.agentInboxFeatures.areLooksOn(user.organizationId),
    ]);

    return { ...address, canPickLook };
  }

  /**
   * How many messages the account's agents sent to people today and this month, out of how many they may, as the
   * dashboard shows it. Both are `null` where nothing is counted: self-hosted, or without the cache.
   */
  @Get('/message-usage')
  @NoCustomerData('message counts and limits')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  async getMessageUsage(@UserSession() user: UserSessionData): Promise<HumanMessageUsageResponseDto> {
    const usage = await this.messageQuota.usage(user.organizationId);

    return { daily: usage?.daily ?? null, monthly: usage?.monthly ?? null };
  }

  @Post('/setup')
  @NoCustomerData('the relay agent and the operator’s subscriber id')
  @HttpCode(HttpStatus.OK)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  async setup(
    @UserSession() user: UserSessionData,
    @Body() body: SetupHumanRelayRequestDto,
    @Headers() headers: Record<string, unknown>,
    @Headers(NOVU_ANALYTICS_SOURCE_HEADER) analyticsSource?: string,
    @Headers(AGENT_INBOX_VIA_HEADER) via?: string,
    @Headers(AGENT_INBOX_HOST_HEADER) host?: string
  ): Promise<SetupHumanRelayResponseDto> {
    const result = await this.setupHumanRelayUsecase.execute(
      SetupHumanRelayCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        subscriberId: body.subscriberId,
        operator: body.operator,
        agentIdentifier: body.agentIdentifier,
        agentName: body.agentName,
        agentDescription: body.agentDescription,
        inboxHandle: body.inboxHandle,
        email: body.email,
        // Hosts hold the same key, so only the dashboard's server, which read it from Clerk, can vouch for an address.
        emailVerified: body.emailVerified === true && carriesHumanDashboardSecret(headers),
        firstName: body.firstName,
        lastName: body.lastName,
        defaultVia: body.defaultVia,
        analyticsSource: readAnalyticsSource(analyticsSource),
        look: await this.lookOfNewAgent(body, user.organizationId, headers),
      })
    );

    // The hosted MCP server creates the agent and is already the host: record it so the dashboard
    // shows connected without waiting for a later inbox_list. Recording never fails the setup.
    if (readHostVia(via) === 'mcp') {
      await this.hostStatus.recordConnected(
        { environmentId: user.environmentId, organizationId: user.organizationId },
        result.agentId,
        { via: 'mcp', id: readHostId(host) }
      );
    }

    return result;
  }

  /**
   * Changes the relay agent `human setup` made: renames or describes it (people see that on the invite
   * page, in emails and on the agent's Telegram bot), sets who can reach it and whether it acknowledges
   * incoming messages, and pauses or resumes it. Those settings are the operator's, on the dashboard; a host
   * gets 403 `dashboard_only`.
   */
  @Patch('/agent')
  @NoCustomerData('the relay agent’s settings')
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  updateAgent(
    @UserSession() user: UserSessionData,
    @Body() body: UpdateHumanAgentRequestDto,
    @Headers() headers: Record<string, unknown>
  ): Promise<HumanAgentResponseDto> {
    if (body.reach !== undefined || body.paused !== undefined || body.acknowledgeOnReceived !== undefined) {
      assertFromHumanDashboard(headers);
    }

    return this.updateHumanAgentUsecase.execute(
      UpdateHumanAgentCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        agentIdentifier: body.agentIdentifier,
        name: body.name,
        description: body.description,
        reach: body.reach,
        paused: body.paused,
        acknowledgeOnReceived: body.acknowledgeOnReceived,
      })
    );
  }

  /**
   * Deletes the relay agent for good: its address, channels, conversations and what hosts it had, so the
   * address can be taken again. Contacts and the account stay. Afterwards `GET /human/agent` answers 404,
   * as it does before `human setup`. Only the operator's dashboard may; a host gets 403 `dashboard_only`.
   */
  @Delete('/agent')
  @NoCustomerData('no body')
  @HttpCode(HttpStatus.NO_CONTENT)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  async deleteAgent(
    @UserSession() user: UserSessionData,
    @Query() query: HumanAgentQueryDto,
    @Headers() headers: Record<string, unknown>
  ): Promise<void> {
    assertFromHumanDashboard(headers);

    await this.deleteHumanAgentUsecase.execute(
      DeleteHumanAgentCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        agentIdentifier: query.agentIdentifier,
      })
    );
  }

  /**
   * The onboarding test. Mail leaves from the Agent Email Inbox, addressed to the operator, so their reply
   * comes back to that inbox. Only the operator's dashboard may send it.
   */
  @Post('/agent/test-email')
  @NoCustomerData('whether the test email was sent')
  @HttpCode(HttpStatus.OK)
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  sendTestEmail(
    @UserSession() user: UserSessionData,
    @Body() body: SendHumanTestEmailRequestDto,
    @Headers() headers: Record<string, unknown>
  ): Promise<SendHumanTestEmailResponseDto> {
    assertFromHumanDashboard(headers);

    return this.sendHumanTestEmailUsecase.execute(
      SendHumanTestEmailCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        agentIdentifier: body.agentIdentifier,
        email: body.email,
      })
    );
  }

  /**
   * The relay agent with its name, description, picture, who can reach it and whether it is paused. A 404
   * before `human setup` has made it.
   */
  @Get('/agent')
  @NoCustomerData('the relay agent, with the account owner’s name as its operator')
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  getAgent(@UserSession() user: UserSessionData, @Query() query: HumanAgentQueryDto): Promise<HumanAgentResponseDto> {
    return this.humanAgentPicture.get(relayOf(user, query.agentIdentifier));
  }

  /**
   * A host shows the agent's card to its operator (`agent_card` over MCP, `agentinbox card` in the CLI): what the
   * agent says, its name, address, link and look. The first showing is kept on the agent, with the host that
   * showed it, which is how the dashboard's onboarding sees the agent say hi.
   */
  @Post('/agent/card')
  @NoCustomerData('the agent’s card, with the account owner’s name as its operator')
  @HttpCode(HttpStatus.OK)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  showAgentCard(
    @UserSession() user: UserSessionData,
    @Body() body: HumanAgentQueryDto,
    @Headers(AGENT_INBOX_VIA_HEADER) via?: string,
    @Headers(AGENT_INBOX_HOST_HEADER) host?: string,
    @Headers(NOVU_ANALYTICS_SOURCE_HEADER) analyticsSource?: string
  ): Promise<ShowHumanAgentCardResponseDto> {
    const hostVia = readHostVia(via);

    return this.showHumanAgentCardUsecase.execute(
      ShowHumanAgentCardCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        agentIdentifier: body.agentIdentifier,
        hostVia,
        // A host that didn't say which it is counts as any other host, as its inbox checks do.
        hostId: hostVia ? (readHostId(host) ?? GENERAL_HOST) : undefined,
        analyticsSource: readAnalyticsSource(analyticsSource),
      })
    );
  }

  /**
   * Gives the relay agent a picture: one JPEG or PNG of up to 2 MB, sent as a form upload. It needs an
   * account, because the picture is then served to anyone who opens an invite.
   */
  @Put('/agent/picture')
  @NoCustomerData('the relay agent’s settings')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  @UseInterceptors(FileInterceptor(AGENT_PICTURE_FIELD, { limits: { files: 1, fileSize: AGENT_PICTURE_MAX_BYTES } }))
  async setAgentPicture(
    @UserSession() user: UserSessionData,
    @Query() query: HumanAgentQueryDto,
    @UploadedFile() picture?: { buffer: Buffer }
  ): Promise<HumanAgentResponseDto> {
    assertHasAccount(user);

    if (!picture?.buffer?.length) {
      throw new BadRequestException(`Send the picture as the "${AGENT_PICTURE_FIELD}" file of a form upload.`);
    }

    return this.humanAgentPicture.describe(
      await this.humanAgentPicture.save(relayOf(user, query.agentIdentifier), picture.buffer)
    );
  }

  @Delete('/agent/picture')
  @NoCustomerData('the relay agent’s settings')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  async removeAgentPicture(
    @UserSession() user: UserSessionData,
    @Query() query: HumanAgentQueryDto
  ): Promise<HumanAgentResponseDto> {
    assertHasAccount(user);

    return this.humanAgentPicture.describe(await this.humanAgentPicture.remove(relayOf(user, query.agentIdentifier)));
  }

  /**
   * The look a new agent is made with. The dashboard's server sends the one its operator picked in the
   * onboarding. A host, such as the CLI or the MCP server, may pick one too where looks are on, with an account
   * or without one; elsewhere its look is left out, and the agent has the original one.
   */
  private async lookOfNewAgent(
    body: SetupHumanRelayRequestDto,
    organizationId: string,
    headers: Record<string, unknown>
  ): Promise<AgentLook | undefined> {
    const look = lookToMake(body.look);
    if (!look || carriesHumanDashboardSecret(headers)) {
      return look;
    }

    return (await this.agentInboxFeatures.areLooksOn(organizationId)) ? look : undefined;
  }

  /**
   * The account owner's own contact, so the CLI and the Human dashboard treat the same person as "you", and the
   * agent's look, so the CLI's mascot is the agent's own. Nothing is created here; `POST /human/setup` with
   * `operator` records one.
   */
  @Get('/operator')
  @NoCustomerData('the operator’s subscriber id and the agent’s look')
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  getOperator(@UserSession() user: UserSessionData): Promise<HumanOperatorResponseDto> {
    return this.humanOperator.describe({
      environmentId: user.environmentId,
      organizationId: user.organizationId,
      agentIdentifier: DEFAULT_HUMAN_RELAY_IDENTIFIER,
    });
  }

  /**
   * The operator picks which of their connected channels agents use when a message names none. It is their
   * own choice, so an inviter's `--via` never replaces it.
   */
  @Put('/operator/default-channel')
  @NoCustomerData('the operator’s default channel')
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  setOperatorDefaultChannel(
    @UserSession() user: UserSessionData,
    @Body() body: SetOperatorDefaultChannelRequestDto
  ): Promise<SetOperatorDefaultChannelResponseDto> {
    return this.setOperatorDefaultChannelUsecase.execute(
      SetOperatorDefaultChannelCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        via: body.via,
        agentIdentifier: body.agentIdentifier,
      })
    );
  }

  /**
   * Sends a confirmation link to a new address for the operator, or to the one they signed up with. Agents
   * keep emailing a verified address until the new one is confirmed. The default channel stays as it is.
   */
  @Post('/operator/email')
  @NoCustomerData('the masked address the caller just gave and when its link expires')
  @HttpCode(HttpStatus.OK)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  changeOperatorEmail(
    @UserSession() user: UserSessionData,
    @Body() body: ChangeOperatorEmailRequestDto
  ): Promise<RequestAddressVerificationResponseDto> {
    return this.changeOperatorEmailUsecase.execute(
      ChangeOperatorEmailCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        address: body.address,
        agentIdentifier: body.agentIdentifier,
      })
    );
  }

  /**
   * The claim token of the caller's keyless setup. `human login` hands it to the Human dashboard, so
   * signing in there also moves the setup into the operator's Human account.
   */
  @Post('/claim-token')
  @NoCustomerData('a keyless claim token')
  @HttpCode(HttpStatus.OK)
  @KeylessAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  createClaimToken(@UserSession() user: UserSessionData): Promise<KeylessClaimTokenResponseDto> {
    return this.getKeylessClaimTokenUsecase.execute(
      GetKeylessClaimTokenCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
      })
    );
  }

  @Post('/invites')
  @NoCustomerData('an invite link, its expiry and the apps it offers')
  @UseInterceptors(RedactionInterceptor)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  createInvite(
    @UserSession() user: UserSessionData,
    @Body() body: CreateHumanInviteRequestDto,
    @Req() request: RedactionRequest,
    @Headers(NOVU_ANALYTICS_SOURCE_HEADER) analyticsSource?: string
  ): Promise<CreateHumanInviteResponseDto> {
    // `@RequirePermissions` already checked `AGENT_WRITE`; a Community session carries no permissions to read here.
    if (hidesContactDetails(request.redactionPolicy)) {
      throw new ForbiddenException(
        "Invites can't be created while Hide is on for your role. Owners and Admins can create them."
      );
    }

    return this.createHumanInviteUsecase.execute(
      CreateHumanInviteCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        subscriberId: body.subscriberId,
        agentIdentifier: body.agentIdentifier,
        firstName: body.firstName,
        lastName: body.lastName,
        analyticsSource: readAnalyticsSource(analyticsSource),
      })
    );
  }
}

/**
 * Whoever may create an invite may also see the links of the ones still waiting. An environment's own
 * key (the `human` CLI, the Human dashboard's server) always may; a signed-in member needs `AGENT_WRITE`,
 * and Hide mustn't hide the contact's details from them.
 */
function mayCreateInvites(user: UserSessionData, policy: RedactionPolicy | undefined): boolean {
  if (user.scheme === ApiAuthSchemeEnum.API_KEY || user.scheme === ApiAuthSchemeEnum.KEYLESS) {
    return true;
  }

  if (hidesContactDetails(policy)) {
    return false;
  }

  return user.permissions?.includes(PermissionsEnum.AGENT_WRITE) === true;
}

/**
 * Whether Hide hides a contact's name or addresses from the caller. An invite link opens the public invite page,
 * which shows them unmasked, so such a caller neither creates invites nor sees their links.
 */
function hidesContactDetails(policy: RedactionPolicy | undefined): boolean {
  return (
    policy?.restricted === true &&
    (policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] !== 'visible' ||
      policy.modes[DataClassEnum.SUBSCRIBER_CREDENTIALS] !== 'visible')
  );
}

/** The relay agent a call is about: the one it names, or the one `human setup` makes when asked for no other. */
function relayOf(user: UserSessionData, agentIdentifier?: string) {
  return {
    environmentId: user.environmentId,
    organizationId: user.organizationId,
    agentIdentifier: agentIdentifier ?? DEFAULT_HUMAN_RELAY_IDENTIFIER,
  };
}

/** A setup without an account is a free demo anyone can start, so it can't publish files. */
function assertHasAccount(user: UserSessionData): void {
  if (isResolvedKeylessAuthScheme(user.scheme)) {
    throw new ForbiddenException('A picture needs an Agent Inbox account. Run `npx @agentinbox/cli login` first.');
  }
}
