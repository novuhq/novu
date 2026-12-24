import { DynamicModule, Module } from '@nestjs/common';
import { SendWebhookMessage, SvixProviderService } from '@novu/application-generic';
import { env } from '../../config/env';
import { NoopSendWebhookMessage } from '../inbox/usecases/noop-send-webhook-message.usecase';
import { SharedModule } from '../shared/shared.module';
import { OutboundWebhooksController } from './outbound-webhooks.controller';
import { SvixEventsController } from './svix-events.controller';
import { CreateWebhookPortalUsecase } from './usecases/create-webhook-portal-token/create-webhook-portal.usecase';
import { GetWebhookPortalTokenUsecase } from './usecases/get-webhook-portal-token/get-webhook-portal-token.usecase';
import { RecordSvixEndpointEvent } from './usecases/record-svix-endpoint-event/record-svix-endpoint-event.usecase';

@Module({})
class OutboundWebhooksModuleDefinition {}

const cachedOutboundWebhooksRootModule: Partial<Record<'enterprise' | 'community', DynamicModule>> = {};

export const OutboundWebhooksModule = {
  forRoot(): DynamicModule {
    const isEnterprise = env.NOVU_ENTERPRISE === 'true' || env.CI_EE_TEST;
    const cacheKey = isEnterprise ? 'enterprise' : 'community';
    const hit = cachedOutboundWebhooksRootModule[cacheKey];

    if (hit) {
      return hit;
    }

    if (isEnterprise) {
      cachedOutboundWebhooksRootModule.enterprise = {
        module: OutboundWebhooksModuleDefinition,
        imports: [SharedModule],
        controllers: [OutboundWebhooksController, SvixEventsController],
        providers: [
          GetWebhookPortalTokenUsecase,
          CreateWebhookPortalUsecase,
          RecordSvixEndpointEvent,
          SvixProviderService,
          SendWebhookMessage,
        ],
        exports: [SendWebhookMessage],
      };

      return cachedOutboundWebhooksRootModule.enterprise;
    }

    cachedOutboundWebhooksRootModule.community = {
      module: OutboundWebhooksModuleDefinition,
      imports: [SharedModule],
      providers: [
        {
          provide: SendWebhookMessage,
          useClass: NoopSendWebhookMessage,
        },
      ],
      exports: [SendWebhookMessage],
    };

    return cachedOutboundWebhooksRootModule.community;
  },
};
