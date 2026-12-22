import { Controller, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { NoCustomerData } from '@novu/application-generic';
import { Request, Response } from 'express';
import { ManagedAgentService } from './managed-agent.service';

@Controller('/agents')
@ApiExcludeController()
export class ManagedRuntimeController {
  constructor(private managedAgentService: ManagedAgentService) {}

  @Post('/events')
  @NoCustomerData('an acknowledgement')
  async handleAgentEvents(@Req() req: Request, @Res() res: Response) {
    await this.managedAgentService.handleWebhook(req, res);
  }
}
