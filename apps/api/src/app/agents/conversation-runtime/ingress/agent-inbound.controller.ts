import { Controller, Get, HttpCode, HttpException, HttpStatus, Param, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PinoLogger } from '@novu/application-generic';
import { Request, Response } from 'express';
import { getClientIp } from '../../../shared/utils/client-ip';
import { stripQuery } from '../../../shared/utils/mappers';
import type { AgentConfigResolveSource } from '../../channels/agent-config-resolver.service';
import { AgentInactiveException } from '../../shared/errors/agent-inactive.exception';
import { AgentIntegrationDisconnectedException } from '../../shared/errors/agent-integration-disconnected.exception';
import { AgentRequestLogWriter } from '../request-logs/agent-request-log.writer';
import { AgentWebhookLog, runWithAgentWebhookLog } from '../request-logs/agent-webhook-log';
import { InboundDispatcher } from './inbound.dispatcher';

const WEBHOOK_URL_PATTERN = '/v1/agents/:agentId/webhook/:integrationIdentifier';

@Controller('/agents')
@ApiExcludeController()
export class AgentInboundController {
  constructor(
    private inboundDispatcher: InboundDispatcher,
    private readonly requestLogWriter: AgentRequestLogWriter,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @Get('/:agentId/webhook/:integrationIdentifier')
  async handleWebhookVerification(
    @Param('agentId') agentId: string,
    @Param('integrationIdentifier') integrationIdentifier: string,
    @Req() req: Request,
    @Res() res: Response
  ) {
    return this.routeWebhook(agentId, integrationIdentifier, req, res, 'webhook_verification');
  }

  @Post('/:agentId/webhook/:integrationIdentifier')
  @HttpCode(HttpStatus.OK)
  async handleInboundWebhook(
    @Param('agentId') agentId: string,
    @Param('integrationIdentifier') integrationIdentifier: string,
    @Req() req: Request,
    @Res() res: Response
  ) {
    return this.routeWebhook(agentId, integrationIdentifier, req, res, 'webhook_message');
  }

  /**
   * With analytics logs on, the webhook is handled inside an `AgentWebhookLog`, written as an API Logs row once its
   * background work settled — after the platform was answered, so the ack is never delayed.
   */
  private async routeWebhook(
    agentId: string,
    integrationIdentifier: string,
    req: Request,
    res: Response,
    source: AgentConfigResolveSource
  ) {
    if (!AgentRequestLogWriter.isAnalyticsLogsEnabled()) {
      return this.dispatch(agentId, integrationIdentifier, req, res, source);
    }

    const log = new AgentWebhookLog({
      method: req.method,
      url: stripQuery(req.originalUrl),
      urlPattern: WEBHOOK_URL_PATTERN,
      hostname: req.hostname,
      ip: getClientIp(req) ?? '',
      userAgent: req.headers['user-agent'] ?? '',
      body: (req as Request & { rawBody?: Buffer }).rawBody ?? req.body,
      parsedBody: req.body,
    });

    try {
      await runWithAgentWebhookLog(log, () => this.dispatch(agentId, integrationIdentifier, req, res, source, log));
    } finally {
      log.trace('agent_webhook_responded', 'success', `Novu answered the platform HTTP ${res.statusCode}`);
      void this.requestLogWriter.writeWebhook(log);
    }
  }

  private async dispatch(
    agentId: string,
    integrationIdentifier: string,
    req: Request,
    res: Response,
    source: AgentConfigResolveSource,
    log?: AgentWebhookLog
  ) {
    try {
      await this.inboundDispatcher.handleWebhook(agentId, integrationIdentifier, req, res, { source });
    } catch (err) {
      if (err instanceof AgentInactiveException || err instanceof AgentIntegrationDisconnectedException) {
        if (log && err.tenant) {
          log.resolved({
            organizationId: err.tenant.organizationId,
            environmentId: err.tenant.environmentId,
            agentId,
            integrationIdentifier,
            platform: err.tenant.platform ?? '',
          });
          log.misconfigured(err.message);
        }

        // Return 200 to avoid retries by the delivery provider
        res.status(HttpStatus.OK).json({});

        return;
      }

      if (err instanceof HttpException) {
        // Only for a known agent: a webhook for an unknown one gets no row.
        if (log?.tenant) {
          log.misconfigured(err.message);
        }

        res.status(err.getStatus()).json(err.getResponse());
      } else {
        throw err;
      }
    }
  }
}
