import { Module } from '@nestjs/common';
import { ResolveTriggerContexts } from '@novu/application-generic';
import { ContextRepository } from '@novu/dal';
import { SharedModule } from '../shared/shared.module';
import { CreateSubscriberToken } from './usecases/create-subscriber-token/create-subscriber-token.usecase';

/** Token minting, shared by the public subscribers API and the dashboard Inbox token route. */
@Module({
  imports: [SharedModule],
  providers: [CreateSubscriberToken, ResolveTriggerContexts, ContextRepository],
  exports: [CreateSubscriberToken],
})
export class SubscriberTokensModule {}
