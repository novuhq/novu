import { Module } from '@nestjs/common';

import { SharedModule } from '../shared/shared.module';
import { AgentSetupController } from './agent-setup.controller';
import { AgentSetupFunnelService } from './services/agent-setup-funnel.service';
import { AgentSetupReportsService } from './services/agent-setup-reports.service';
import { USE_CASES } from './usecases';

@Module({
  imports: [SharedModule],
  controllers: [AgentSetupController],
  providers: [...USE_CASES, AgentSetupReportsService, AgentSetupFunnelService],
})
export class AgentSetupModule {}
