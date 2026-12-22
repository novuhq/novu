import { ConversationActivityDto, ConversationHumanInteractionData } from '@/api/conversations';
import { type TextLine, textLine } from './conversation-text-line';

/** What the overview says about human-in-the-loop; a field Hide hid in either line is a hidden part. */
export type HitlOverviewState = {
  title: TextLine;
  detail: TextLine;
  isPending: boolean;
};

const HITL_REQUEST_TYPES = new Set(['tool_approval_request', 'human_interaction_request']);
const HITL_RESPONSE_TYPES = new Set(['tool_approval_decision', 'human_interaction_response']);

export function isHitlTimelineActivity(activity: ConversationActivityDto): boolean {
  return HITL_REQUEST_TYPES.has(activity.type) || HITL_RESPONSE_TYPES.has(activity.type);
}

export function getHumanInteraction(activity: ConversationActivityDto): ConversationHumanInteractionData | undefined {
  return activity.richContent?.humanInteraction;
}

export function formatToolInputPreview(input: Record<string, unknown> | undefined): string {
  if (!input || Object.keys(input).length === 0) {
    return '{}';
  }

  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

export function getHitlTimelineLabel(activity: ConversationActivityDto): TextLine {
  if (activity.type === 'tool_approval_request') {
    const toolName = activity.toolData?.toolName ?? 'tool';

    return textLine`Tool approval required: ${toolName}`;
  }

  if (activity.type === 'tool_approval_decision') {
    const toolName = activity.toolData?.toolName ?? 'tool';
    const actor = activity.senderName ?? activity.senderId;
    const approved = activity.toolData?.approved;

    if (approved) {
      return textLine`Approved ${toolName} · ${actor}`;
    }

    return textLine`Denied ${toolName} · ${actor}`;
  }

  if (activity.type === 'human_interaction_request') {
    return getHumanRequestLabel(activity);
  }

  if (activity.type === 'human_interaction_response') {
    return getHumanResponseLabel(activity);
  }

  return textLine`${activity.content}`;
}

function getHumanRequestLabel(activity: ConversationActivityDto): TextLine {
  const human = getHumanInteraction(activity);
  const title = human?.title ?? activity.content;

  switch (human?.kind) {
    case 'ask':
      return textLine`Waiting for answer: ${title}`;
    case 'choose':
      return textLine`Choice required: ${title}`;
    case 'tell':
      return textLine`Notice sent: ${title}`;
    case 'approve':
      return textLine`Approval required: ${title}`;
    default:
      return activity.content ? textLine`${activity.content}` : textLine`Human input required: ${title}`;
  }
}

function getHumanResponseLabel(activity: ConversationActivityDto): TextLine {
  const human = getHumanInteraction(activity);
  const title = human?.title ?? activity.content;
  const actor = activity.senderName ?? activity.senderId;

  switch (human?.status) {
    case 'approved':
      return textLine`Approved by ${actor}`;
    case 'denied':
      return textLine`Denied by ${actor}`;
    case 'answered':
      return human.text?.trim() ? textLine`Answered by ${actor}: ${human.text.trim()}` : textLine`Answered by ${actor}`;
    case 'expired':
      return textLine`Expired: ${title}`;
    case 'canceled':
      return textLine`Canceled: ${title}`;
    case 'delivered':
      return textLine`Delivered: ${title}`;
    default:
      return textLine`${activity.content}`;
  }
}

/** What the human was asked about, without the state wording the overview keeps on its second line. */
function getHitlSubject(activity: ConversationActivityDto): TextLine {
  const human = getHumanInteraction(activity);
  if (human?.title) {
    return textLine`${human.title}`;
  }

  if (activity.toolData?.toolName) {
    return textLine`Tool approval: ${activity.toolData.toolName}`;
  }

  return textLine`${activity.content}`;
}

function getHitlOutcome(activity: ConversationActivityDto): TextLine {
  const actor = activity.senderName ?? activity.senderId;

  if (activity.type === 'tool_approval_decision') {
    return activity.toolData?.approved ? textLine`Approved by ${actor}` : textLine`Denied by ${actor}`;
  }

  switch (getHumanInteraction(activity)?.status) {
    case 'approved':
      return textLine`Approved by ${actor}`;
    case 'denied':
      return textLine`Denied by ${actor}`;
    case 'answered':
      return textLine`Answered by ${actor}`;
    case 'expired':
      return textLine`Expired without a response`;
    case 'canceled':
      return textLine`Canceled`;
    case 'delivered':
      return textLine`Delivered`;
    default:
      return textLine`${activity.content}`;
  }
}

/**
 * The timeline loads one page of activities, oldest first. A request on that page can be settled by a
 * response on a page the dashboard never fetched, so pending is only claimed when the page holds the
 * whole conversation.
 */
export function getHitlOverviewState(
  activities: ConversationActivityDto[],
  options?: { hasCompleteHistory?: boolean }
): HitlOverviewState | null {
  const hitlActivities = activities.filter(isHitlTimelineActivity);
  if (hitlActivities.length === 0) {
    return null;
  }

  if (options?.hasCompleteHistory === false) {
    const latest = hitlActivities[hitlActivities.length - 1];

    return {
      title: getHitlSubject(latest),
      detail: textLine`Latest human-in-the-loop activity`,
      isPending: false,
    };
  }

  const decidedApprovalIds = new Set(
    hitlActivities
      .filter((activity) => activity.type === 'tool_approval_decision' && activity.toolData?.approvalId)
      .map((activity) => activity.toolData?.approvalId as string)
  );
  const settledInteractionIds = new Set(
    hitlActivities
      .filter((activity) => activity.type === 'human_interaction_response')
      .map((activity) => getHumanInteraction(activity)?.interactionIdentifier)
      .filter((id): id is string => Boolean(id))
  );

  const pending = [...hitlActivities].reverse().find((activity) => {
    if (activity.type === 'tool_approval_request') {
      const approvalId = activity.toolData?.approvalId;

      return Boolean(approvalId && !decidedApprovalIds.has(approvalId));
    }

    if (activity.type === 'human_interaction_request') {
      const interactionIdentifier = getHumanInteraction(activity)?.interactionIdentifier;

      return Boolean(interactionIdentifier && !settledInteractionIds.has(interactionIdentifier));
    }

    return false;
  });

  if (pending) {
    return {
      title: getHitlSubject(pending),
      detail: textLine`Waiting for a human response`,
      isPending: true,
    };
  }

  const latestResponse = [...hitlActivities].reverse().find((activity) => HITL_RESPONSE_TYPES.has(activity.type));

  if (!latestResponse) {
    return null;
  }

  return {
    title: getHitlSubject(latestResponse),
    detail: getHitlOutcome(latestResponse),
    isPending: false,
  };
}
