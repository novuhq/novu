import { isHiddenValue } from '@novu/shared';
import { ConversationActivityDto } from '@/api/conversations';
import { type TextLine, textLine } from './conversation-text-line';

function buildHiddenCardMessageIds(activities: ConversationActivityDto[]): Set<string> {
  const ids = new Set<string>();

  for (const activity of activities) {
    if (
      (activity.type === 'tool_approval_request' || activity.type === 'human_interaction_request') &&
      activity.platformMessageId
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
 * The line Novu wrote for a tool call, an MCP connection, a custom event or a workflow reply, rebuilt from the fields
 * Hide leaves, as the content it was written into reads `••••••` once Hide hides it. A workflow reply names the
 * subscriber by ID, as the line itself does for a subscriber without a first name.
 */
function rebuildHiddenLine(activity: ConversationActivityDto): string | undefined {
  switch (activity.type) {
    case 'tool_call': {
      const toolName = asShownText(activity.toolData?.toolName);

      return toolName && `Called ${toolName}`;
    }
    case 'mcp_connection_request': {
      const displayName = asShownText(activity.richContent?.mcpConnection?.displayName);

      return displayName && `Connect ${displayName}`;
    }
    case 'mcp_connection_result': {
      const connection = activity.richContent?.mcpConnection;

      return connection && (connection.status === 'connected' ? 'Connection completed' : 'Connection failed');
    }
    case 'custom':
      return asShownText(activity.richContent?.custom?.name);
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
