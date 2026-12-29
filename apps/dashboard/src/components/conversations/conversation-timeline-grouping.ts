import { isHiddenValue } from '@novu/shared';
import { ConversationActivityDto } from '@/api/conversations';
import { type TextLine, textLine } from './conversation-text-line';

function buildHiddenCardMessageIds(activities: ConversationActivityDto[]): Set<string> {
  const ids = new Set<string>();

  for (const activity of activities) {
    // A message ID Hide hid reads the same `••••••` on every message, so it can't name the card's own message.
    if (
      (activity.type === 'tool_approval_request' || activity.type === 'human_interaction_request') &&
      activity.platformMessageId &&
      !isHiddenValue(activity.platformMessageId)
    ) {
      ids.add(activity.platformMessageId);
    }
  }

  return ids;
}

/**
 * Ledger rows we intentionally omit from the dashboard timeline.
 * They may still exist for runtime history (e.g. tool_result) or managed plan cards (tool-use).
 */
function isHiddenTimelineActivity(activity: ConversationActivityDto, hiddenCardMessageIds: Set<string>): boolean {
  if (activity.type === 'tool_result') {
    return true;
  }

  if (activity.type === 'signal' && activity.signalData?.type === 'tool-use') {
    return true;
  }

  if (activity.type !== 'message' || activity.senderType !== 'agent' || !activity.platformMessageId) {
    return false;
  }

  return hiddenCardMessageIds.has(activity.platformMessageId);
}

function asShownText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' && !isHiddenValue(value) ? value : undefined;
}

/**
 * The line Novu wrote for a failed MCP connection or a workflow reply, rebuilt from the fields Hide leaves, as the
 * content it was written into reads `••••••` once Hide hides it: a failed connection's line holds the error, a workflow
 * reply's names the subscriber. The reply names them by ID, as the line itself does for a subscriber without a first
 * name. The API leaves every other line Novu writes visible.
 */
function rebuildHiddenLine(activity: ConversationActivityDto): string | undefined {
  switch (activity.type) {
    case 'mcp_connection_result': {
      const connection = activity.richContent?.mcpConnection;

      return connection && connection.status !== 'connected' ? 'Connection failed' : undefined;
    }
    case 'signal': {
      if (activity.signalData?.type !== 'workflow_origin') {
        return undefined;
      }

      const payload: Record<string, unknown> = activity.signalData.payload ?? {};
      const replier = asShownText(payload.subscriberId) ?? 'Subscriber';

      return `${replier} replied to the message from ${asShownText(payload.workflowIdentifier) ?? 'unknown'}`;
    }
    default:
      return undefined;
  }
}

/** The line a timeline row shows. Content Hide hid is a hidden part, unless the line can be rebuilt without it. */
export function getTimelineLabel(activity: ConversationActivityDto): TextLine {
  if (activity.type === 'edit') {
    return textLine`Card updated: ${activity.content}`;
  }

  return textLine`${(isHiddenValue(activity.content) && rebuildHiddenLine(activity)) || activity.content}`;
}

export function groupActivitiesForTimeline(activities: ConversationActivityDto[]): ConversationActivityDto[] {
  const hiddenCardMessageIds = buildHiddenCardMessageIds(activities);

  return activities.filter((activity) => !isHiddenTimelineActivity(activity, hiddenCardMessageIds));
}
