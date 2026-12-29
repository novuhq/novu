import { AsyncLocalStorage } from 'node:async_hooks';
import { AgentPlatformEnum } from '../enums/agent-platform.enum';
import { asRecord } from './raw-record';
import { extractWorkspaceId } from './workspace-id';

const slackEventWorkspace = new AsyncLocalStorage<string>();

/**
 * Remembers which installed workspace a Slack event was delivered for while `fn` handles it. The Chat SDK hands the
 * handlers only the inner `event`, whose `team` is not documented and can be the author's own workspace on Slack
 * Connect. The envelope names the workspace whose installation received it, which is also the one the adapter takes the
 * bot token from.
 */
export function runWithSlackEventWorkspace<T>(platform: AgentPlatformEnum, body: unknown, fn: () => T): T {
  const envelope = platform === AgentPlatformEnum.SLACK ? asRecord(body) : undefined;
  if (envelope?.type !== 'event_callback') {
    return fn();
  }

  const authorization = Array.isArray(envelope.authorizations) ? asRecord(envelope.authorizations[0]) : undefined;
  const workspaceId = authorization?.team_id || envelope.team_id;

  return typeof workspaceId === 'string' && workspaceId ? slackEventWorkspace.run(workspaceId, fn) : fn();
}

/** The workspace (Slack) or tenant (Teams) an inbound turn happened in, or `undefined` when nothing says. */
export function inboundWorkspaceIdOf(platform: AgentPlatformEnum, rawEvent: unknown): string | undefined {
  const installed = platform === AgentPlatformEnum.SLACK ? slackEventWorkspace.getStore() : undefined;

  return installed ?? extractWorkspaceId(platform, rawEvent) ?? undefined;
}
