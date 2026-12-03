import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  FeatureFlagsService,
  PinoLogger,
  ResolveTriggerContexts,
  ResolveTriggerContextsCommand,
} from '@novu/application-generic';
import {
  NovuTokens,
  SubscriberLoginClaims,
  SubscriberTopicGrantClaims,
  TOKEN_KINDS,
} from '../../../shared/services/novu-tokens.service';
import { assertSubscriberTokensEnabled } from '../../../shared/utils/assert-subscriber-tokens-enabled';
import { CreateSubscriberTokenResponseDto } from '../../dtos/create-subscriber-token-response.dto';
import { CreateSubscriberTokenCommand } from './create-subscriber-token.command';

@Injectable()
export class CreateSubscriberToken {
  constructor(
    private novuTokens: NovuTokens,
    private featureFlagsService: FeatureFlagsService,
    private resolveTriggerContexts: ResolveTriggerContexts,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: CreateSubscriberTokenCommand): Promise<CreateSubscriberTokenResponseDto> {
    await assertSubscriberTokensEnabled({
      featureFlagsService: this.featureFlagsService,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
    });

    return command.request.topic === undefined
      ? this.mintLogin(command)
      : this.mintTopicGrant(command, command.request.topic);
  }

  /** The customer's server signs the token's context, so it is stored like a trigger's: data given replaces data. */
  private async mintLogin(command: CreateSubscriberTokenCommand): Promise<CreateSubscriberTokenResponseDto> {
    const { context, subscriber, expiresIn } = command.request;
    if (context) {
      await this.resolveTriggerContexts.execute(
        ResolveTriggerContextsCommand.create({
          environmentId: command.environmentId,
          organizationId: command.organizationId,
          userId: command.userId,
          context,
        })
      );
    }

    const scope = command.request.scope ?? [];
    const claims: SubscriberLoginClaims = {
      iss: command.environmentId,
      aud: 'novu',
      sub: command.subscriberId,
      ...(context && { context }),
      ...(subscriber && { subscriber }),
      scope,
      jti: randomUUID(),
    };
    const signed = this.novuTokens.sign(
      'subscriberLogin',
      claims,
      expiresIn ?? TOKEN_KINDS.subscriberLogin.maxLifetimeSeconds
    );
    const expiresAt = signed.expiresAt.toISOString();

    this.logger.info(
      {
        jti: claims.jti,
        subscriberId: command.subscriberId,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        scope,
        expiresAt,
      },
      'Subscriber login token created'
    );

    return { token: signed.token, expiresAt };
  }

  private mintTopicGrant(command: CreateSubscriberTokenCommand, topic: string): CreateSubscriberTokenResponseDto {
    const claims: SubscriberTopicGrantClaims = {
      iss: command.environmentId,
      aud: 'novu',
      sub: command.subscriberId,
      topic,
      jti: randomUUID(),
    };
    const signed = this.novuTokens.sign(
      'subscriberTopicGrant',
      claims,
      command.request.expiresIn ?? TOKEN_KINDS.subscriberTopicGrant.maxLifetimeSeconds
    );
    const expiresAt = signed.expiresAt.toISOString();

    this.logger.info(
      {
        jti: claims.jti,
        subscriberId: command.subscriberId,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        topic,
        expiresAt,
      },
      'Subscriber topic grant created'
    );

    return { token: signed.token, expiresAt };
  }
}
