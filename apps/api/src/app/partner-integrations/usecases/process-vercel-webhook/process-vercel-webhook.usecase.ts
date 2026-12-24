import crypto from 'node:crypto';
import { BadRequestException, HttpException, Injectable, InternalServerErrorException } from '@nestjs/common';
import { PinoLogger, runAsAuditActor } from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  CommunityUserRepository,
  EnvironmentEntity,
  EnvironmentRepository,
  MemberRepository,
} from '@novu/dal';
import { AuditActorTypeEnum, AuditSourceEnum } from '@novu/shared';
import { env } from '../../../../config/env';
import { Sync } from '../../../bridge/usecases/sync';
import { areHexDigestsEqual } from '../../../shared/helpers/timing-safe-equal';
import { ProcessVercelWebhookCommand } from './process-vercel-webhook.command';

const VERCEL_AUDIT_ACTOR = { type: AuditActorTypeEnum.SERVICE, id: AuditSourceEnum.VERCEL, name: 'Vercel' };

@Injectable()
export class ProcessVercelWebhook {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private environmentRepository: EnvironmentRepository,
    private syncUsecase: Sync,
    private memberRepository: MemberRepository,
    private communityUserRepository: CommunityUserRepository,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: ProcessVercelWebhookCommand) {
    const eventType = command.body.type;
    if (eventType !== 'deployment.succeeded') {
      this.logger.info(`Skipping processing Vercel webhook event: ${eventType}`);

      return true;
    }

    this.verifySignature(command.signatureHeader, command.body);

    const payload = command.body.payload;
    if (!payload?.team?.id || !payload?.project?.id || !payload?.deployment?.url) {
      throw new BadRequestException('Invalid webhook payload: missing required fields');
    }

    const teamId = payload.team.id;
    const projectId = payload.project.id;
    const deploymentUrl = payload.deployment.url;
    const vercelEnvironment = payload.target || 'preview';

    this.logger.info(
      {
        teamId,
        projectId,
        vercelEnvironment,
        deploymentUrl,
      },
      `Processing vercel webhook for ${vercelEnvironment}`
    );

    const organizations = await this.organizationRepository.find(
      {
        'partnerConfigurations.teamId': teamId,
        'partnerConfigurations.projectIds': projectId,
      },
      { 'partnerConfigurations.$': 1 }
    );

    if (!organizations || organizations.length === 0) {
      throw new BadRequestException('Organization not found for vercel webhook integration');
    }

    for (const organization of organizations) {
      let environment: EnvironmentEntity | null;

      // TODO: we should think about how to handle different Vercel environments that are not production or development
      if (vercelEnvironment === 'production') {
        environment = await this.environmentRepository.findOne({
          _organizationId: organization._id,
          name: 'Production',
        });
      } else {
        environment = await this.environmentRepository.findOne({
          _organizationId: organization._id,
          name: 'Development',
        });
      }

      if (!environment) {
        throw new BadRequestException('Environment Not Found');
      }

      try {
        const orgOwner = await this.memberRepository.getOrganizationOwnerAccount(environment._organizationId);
        if (!orgOwner) {
          throw new BadRequestException('Organization owner not found');
        }

        const internalUser = await this.communityUserRepository.findOne({ externalId: orgOwner?._userId });

        if (!internalUser) {
          throw new BadRequestException('User not found');
        }

        // No person deploys here: the sync runs as the owner for its commands, but its changes are Vercel's.
        await runAsAuditActor(VERCEL_AUDIT_ACTOR, AuditSourceEnum.VERCEL, () =>
          this.syncUsecase.execute({
            organizationId: environment._organizationId,
            userId: internalUser?._id as string,
            environmentId: environment._id,
            bridgeUrl: `https://${deploymentUrl}/api/novu`,
            source: 'vercel',
          })
        );
      } catch (error) {
        if (error instanceof HttpException) {
          throw error;
        }

        this.logger.error(
          {
            err: error,
            organizationId: organization._id,
            teamId,
            projectId,
          },
          'Failed to process Vercel webhook for organization'
        );

        throw new InternalServerErrorException(
          `Failed to process Vercel webhook: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      }
    }

    return true;
  }

  // biome-ignore lint/suspicious/noExplicitAny: existing webhook body type is outside this change
  private verifySignature(signature: string, body: any): void {
    const secret = env.VERCEL_CLIENT_SECRET;

    if (!signature || !secret) {
      throw new BadRequestException('Missing signature or secret');
    }

    const computedSignature = crypto.createHmac('sha1', secret).update(JSON.stringify(body)).digest('hex');

    if (!areHexDigestsEqual(computedSignature, signature)) {
      throw new BadRequestException('Invalid signature');
    }
  }
}
