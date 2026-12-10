import { Module } from '@nestjs/common';
import { SharedModule } from '../shared/shared.module';
import { JwksController } from './jwks.controller';
import { OAuthProtectedResourceController } from './oauth-protected-resource.controller';

@Module({
  imports: [SharedModule],
  controllers: [OAuthProtectedResourceController, JwksController],
})
export class WellKnownModule {}
