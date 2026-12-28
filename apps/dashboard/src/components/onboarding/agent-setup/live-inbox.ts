import type { AgentSetupProgress, IEnvironment, InboxTheme } from '@novu/shared';

/** What the dashboard needs to open the Inbox of the user's app: the same subscriber, context and look. */
export type LiveInbox = {
  applicationIdentifier: string;
  subscriberId: string;
  context?: Record<string, string>;
  theme?: InboxTheme;
};

/** Absent until the user's app loaded the Inbox, and when Novu does not know which subscriber that app shows. */
export function liveInboxOf(
  environment: Pick<IEnvironment, 'identifier'> | undefined,
  progress: AgentSetupProgress | undefined
): LiveInbox | undefined {
  const inbox = progress?.inbox;

  if (!environment?.identifier || !inbox?.subscriberId) return undefined;

  return {
    applicationIdentifier: environment.identifier,
    subscriberId: inbox.subscriberId,
    context: inbox.context,
    theme: inbox.theme,
  };
}
