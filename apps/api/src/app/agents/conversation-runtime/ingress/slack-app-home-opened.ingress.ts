import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PinoLogger } from '@novu/application-generic';
import { WebClient, type WebClientOptions } from '@slack/web-api';
import { Request as ExpressRequest } from 'express';
import { env } from '../../../../config/env';
import { AgentConfigResolver, ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { captureAgentException } from '../../shared/errors/capture-agent-sentry';
import { resolveWelcomeMessageText } from '../../shared/util/agent-welcome-message';
import { esmImport } from '../../shared/util/esm-import';
import { toWebRequest } from '../../shared/util/express-to-web-request';

/** The part of `@chat-adapter/slack/webhook` used here (ESM-only, so loaded through `esmImport`). */
interface SlackWebhookModule {
  /** Checks the signature and request age, returns the raw body. */
  verifySlackRequest(request: Request, options: { signingSecret?: string }): Promise<string>;
  SlackWebhookVerificationError: new (...args: never[]) => Error;
}

interface SlackAppHomeOpenedPayload {
  team_id?: string;
  authorizations?: Array<{ team_id?: string | null }>;
  event?: { type?: string; tab?: string; user?: string; channel?: string };
}

/** Cheap check on the parsed body, before the signature check: a user opened the app's Messages tab. */
export function isSlackAppHomeMessagesOpenedBody(body: unknown): boolean {
  const payload = body as SlackAppHomeOpenedPayload & { type?: unknown };

  return (
    payload?.type === 'event_callback' && payload.event?.type === 'app_home_opened' && payload.event.tab === 'messages'
  );
}

function workspaceIdOf(payload: SlackAppHomeOpenedPayload): string | undefined {
  return payload.authorizations?.[0]?.team_id || payload.team_id || undefined;
}

/**
 * Sends the agent's welcome message the first time someone opens its Slack Messages tab. Slack does not
 * require it; its Marketplace guidelines ask apps to onboard first-time users, and review checks for that.
 *
 * "First time" is read from Slack itself: the DM with the bot has no messages yet. No state of ours, and users
 * who already talked to the app (e.g. through a backend it used before Novu) are not greeted again.
 *
 * Handled here rather than through the Chat SDK: the adapter only forwards Messages-tab opens with `agentView`
 * on, which also changes typing, DM threading and session status for every Slack agent.
 */
@Injectable()
export class SlackAppHomeOpenedIngress {
  constructor(
    private readonly logger: PinoLogger,
    private readonly agentConfigResolver: AgentConfigResolver
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Verifies the request, then sends the welcome without awaiting it so Slack's 3-second ack is never at risk.
   * Retries are dropped: the first delivery already ran (or failed, in which case one missed welcome is fine).
   */
  async handle(config: ResolvedAgentConfig, req: ExpressRequest): Promise<void> {
    const payload = await this.verify(req, config.credentials.signingSecret);

    if (Number(req.headers['x-slack-retry-num'] ?? 0) > 0) {
      return;
    }

    void this.welcome(config, payload).catch((err) => {
      this.logger.warn(
        { err, agentId: config.agentId, workspaceId: workspaceIdOf(payload) },
        'Could not send the Slack welcome message'
      );
      captureAgentException(err, {
        component: 'slack-app-home-opened-ingress',
        operation: 'send-welcome',
        agentId: config.agentId,
      });
    });
  }

  private async welcome(config: ResolvedAgentConfig, payload: SlackAppHomeOpenedPayload): Promise<void> {
    const channel = payload.event?.channel;
    const workspaceId = workspaceIdOf(payload);
    if (!channel) {
      return;
    }

    const text = resolveWelcomeMessageText({
      welcomeMessage: config.welcomeMessage,
      agentName: config.agentName,
    });
    if (!text) {
      return;
    }

    const installation = await this.agentConfigResolver.resolveSlackInstallation(
      config.environmentId,
      config.organizationId,
      config.integrationIdentifier,
      workspaceId
    );
    if (!installation) {
      // Typical cause: the app was installed through the customer's own OAuth, so Novu never got this workspace's token.
      this.logger.warn(
        { agentId: config.agentId, integrationIdentifier: config.integrationIdentifier, workspaceId },
        'Slack welcome skipped: no Slack connection with a bot token for this workspace'
      );

      return;
    }

    const client = this.createClient(installation.token);
    const history = await client.conversations.history({ channel, limit: 1 });
    if ((history.messages?.length ?? 0) > 0) {
      this.logger.info({ agentId: config.agentId, channel }, 'Slack welcome skipped: the conversation has messages');

      return;
    }

    await client.chat.postMessage({ channel, text, mrkdwn: true });
    this.logger.info({ agentId: config.agentId, channel }, 'Slack welcome message sent');
  }

  protected createClient(token: string): Pick<WebClient, 'conversations' | 'chat'> {
    // Same API base as the Chat SDK adapter: a Slack emulator in tests, a proxy in the Novu Box, or GovSlack.
    const options: WebClientOptions = {};
    if (env.SLACK_API_URL) {
      options.slackApiUrl = env.SLACK_API_URL;
    }

    return new WebClient(token, options);
  }

  private async verify(req: ExpressRequest, signingSecret?: string): Promise<SlackAppHomeOpenedPayload> {
    const { verifySlackRequest, SlackWebhookVerificationError }: SlackWebhookModule =
      await esmImport('@chat-adapter/slack/webhook');

    let body: string;
    try {
      body = await verifySlackRequest(toWebRequest(req), { signingSecret });
    } catch (err) {
      if (err instanceof SlackWebhookVerificationError) {
        throw new UnauthorizedException('Invalid Slack request signature');
      }

      throw err;
    }

    return JSON.parse(body) as SlackAppHomeOpenedPayload;
  }
}
