import { AiResourceTypeEnum, CopilotPageEnum, FeatureFlagsKeysEnum } from '@novu/shared';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { showSuccessToast } from '@/components/primitives/sonner-helpers';
import { IS_AI_FEATURES_ENABLED } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { useFeatureFlag, useLaunchDarklyIdentified, useLaunchDarklyReady } from '@/hooks/use-feature-flag';
import { useFetchLatestAiChat } from '@/hooks/use-fetch-latest-ai-chat';
import { useFetchWorkflow } from '@/hooks/use-fetch-workflow';
import { getIdFromSlug, WORKFLOW_DIVIDER } from '@/utils/id-utils';
import {
  advanceVisitCopilotMode,
  type EditorCopilotMode,
  getCopilotSurface,
  getEditorCopilotAccess,
  isPendingCopilotMode,
  isWebChatMode,
  resolveCopilotMode,
  type VisitCopilotMode,
} from './copilot-mode';
import { CopilotModeContext, LegacyCopilotMigrationContext, useLiveCopilotMode } from './copilot-mode-context';
import { getCopilotOffState } from './copilot-opt-in';
import { CopilotPopoverMount } from './copilot-popover';
import { CopilotWebChatProvider } from './copilot-web-chat-provider';
import { useCopilotBlockedReason } from './use-copilot-blocked-reason';
import { useCopilotPageEnabled } from './use-copilot-pages';
import { useCopilotPendingPrompt } from './use-copilot-pending-prompt';

type VisitMode = VisitCopilotMode & { visitKey: string };

type VisitCopilot = {
  mode: EditorCopilotMode | null;
  /** The visit shows the legacy Copilot only until its unreviewed changes are kept or discarded. */
  isLegacyMigrationPending: boolean;
};

const NO_LEGACY_CHAT = { isPending: false, isError: false, hasPendingChanges: false };

const NO_COPILOT: VisitCopilot = { mode: null, isLegacyMigrationPending: false };

/** The editor keeps its Copilot while an admin has Copilot turned off; only running on Novu Cloud alone stops it. */
function useIsEditorCopilotCloudOnly(): boolean {
  const { blockedReason, isLoading } = useCopilotBlockedReason();

  return getCopilotOffState({ blockedReason, isLoading, isWorkflowEditor: true }) === 'cloud-only';
}

/**
 * Fixes the Copilot mode once per workflow visit: LaunchDarkly pushes flag changes into the page live, and swapping
 * the Copilot mid-chat would unmount the legacy chat and stop its running generation. A flag change applies when the
 * user opens another workflow or reloads. The one exception is a visit held on the legacy Copilot to review its
 * changes: it moves to the live mode as soon as the review is done, with nothing generating.
 *
 * A visit is one workflow in one environment. A workflow ID in the URL survives switching environments, and a
 * read-only Production visit fixes its mode without a legacy chat, so Development must decide again with its own.
 */
function useVisitCopilotMode(workflowSlug: string | undefined, visitKey: string): VisitCopilot {
  // Ready only covers the initial anonymous context; organization-targeted flags need the identified one.
  const isLaunchDarklyReady = useLaunchDarklyReady();
  const isLaunchDarklyIdentified = useLaunchDarklyIdentified();
  const liveMode = useLiveCopilotMode();
  const isAiWorkflowGenerationEnabled =
    useFeatureFlag(FeatureFlagsKeysEnum.IS_AI_WORKFLOW_GENERATION_ENABLED) && IS_AI_FEATURES_ENABLED;
  const isCloudOnly = useIsEditorCopilotCloudOnly();
  const { currentEnvironment } = useEnvironment();
  const { workflow } = useFetchWorkflow({ workflowSlug });
  const isWorkflowsPageEnabled = useCopilotPageEnabled(CopilotPageEnum.WORKFLOWS);
  // Read live, so turning AI workflow generation off still removes the Copilot mid-visit. Self-hosted shows it only to
  // say it runs on Novu Cloud, which needs none of the AI flags.
  const { hasCopilot, isReadOnly: isReadOnlyCopilot } = getEditorCopilotAccess({
    environmentType: currentEnvironment?.type,
    workflow,
    isAiWorkflowGenerationEnabled: isAiWorkflowGenerationEnabled || isCloudOnly,
    isWorkflowsPageEnabled,
    liveMode,
  });
  const { latestChat, isPending, isFetching, error } = useFetchLatestAiChat({
    resourceType: AiResourceTypeEnum.WORKFLOW,
    // The latest-chat endpoint answers 404 (an error toast) while AI workflow generation is off. The legacy chat only
    // ever edited workflows in Development, so a read-only visit has none to review, and a cloud-only one shows neither.
    resourceId:
      workflow && hasCopilot && !isReadOnlyCopilot && !isCloudOnly && isWebChatMode(liveMode)
        ? workflow._id
        : undefined,
  });
  // A cached chat from an earlier visit can be stale while its refresh runs; the visit's mode waits for it.
  const legacyChat = isReadOnlyCopilot
    ? NO_LEGACY_CHAT
    : {
        isPending: isPending || isFetching,
        isError: !!error,
        hasPendingChanges: !!latestChat?.hasPendingChanges,
      };
  const resolvedMode = resolveCopilotMode({
    isFlagsReady: isLaunchDarklyReady && isLaunchDarklyIdentified,
    liveMode,
    legacyChat,
  });
  const [visitMode, setVisitMode] = useState<VisitMode>();

  const currentVisit = visitMode?.visitKey === visitKey ? visitMode : undefined;

  if (!isPendingCopilotMode(resolvedMode)) {
    const nextVisit = advanceVisitCopilotMode(currentVisit, resolvedMode, liveMode, legacyChat.isError);

    if (nextVisit !== currentVisit) {
      setVisitMode({ ...nextVisit, visitKey });
    }
  }

  if (!hasCopilot) {
    return NO_COPILOT;
  }

  // The popover says the Copilot only runs on Novu Cloud, whichever Copilot the flags pick. Copilot turned off in
  // Organization settings leaves the editor's Copilot as it is.
  if (isCloudOnly) {
    return { mode: 'web-chat-popover', isLegacyMigrationPending: false };
  }

  const mode = currentVisit?.mode ?? resolvedMode;

  // The legacy Copilot edits, so a read-only visit never shows it: one fixed on legacy before its flags flipped to web
  // chat shows no Copilot until the user opens another workflow or reloads.
  if (isReadOnlyCopilot && (mode === 'legacy' || mode === 'pending-legacy')) {
    return NO_COPILOT;
  }

  return { mode, isLegacyMigrationPending: !!currentVisit?.isAwaitingLegacyReview && isWebChatMode(liveMode) };
}

/**
 * Tells the user the Copilot changed under them when finishing a review moved the visit to the new one. Turning the
 * web-chat or AI flags off also ends the pending migration, but leaves the visit off web chat, so it says nothing then.
 */
function useAnnounceLegacyMigration(
  visitKey: string,
  isLegacyMigrationPending: boolean,
  mode: EditorCopilotMode | null
) {
  const previous = useRef({ visitKey, isLegacyMigrationPending });
  const hasSwitchedToWebChat = isWebChatMode(mode);

  useEffect(() => {
    const { visitKey: previousKey, isLegacyMigrationPending: wasPending } = previous.current;

    if (previousKey === visitKey && wasPending && !isLegacyMigrationPending && hasSwitchedToWebChat) {
      showSuccessToast('Your changes are resolved. Continue in the new Novu Copilot.');
    }

    previous.current = { visitKey, isLegacyMigrationPending };
  }, [visitKey, isLegacyMigrationPending, hasSwitchedToWebChat]);
}

function CopilotPendingPrompt() {
  useCopilotPendingPrompt();

  return null;
}

/**
 * Decides which Copilot the workflow editor shows on this visit (AI workflow generation; a Development environment and
 * a non-external workflow, or else read-only web chat with the Workflows page on; then the mode flags) and hosts the
 * web-chat conversation when that is the one.
 */
export function CopilotModeProvider({ workflowSlug, children }: { workflowSlug?: string; children: ReactNode }) {
  const { currentUser } = useAuth();
  const { currentEnvironment } = useEnvironment();
  const workflowKey = getIdFromSlug({ slug: workflowSlug ?? '', divider: WORKFLOW_DIVIDER });
  const visitKey = `${currentEnvironment?._id}:${workflowKey}`;
  const { mode, isLegacyMigrationPending } = useVisitCopilotMode(workflowSlug, visitKey);
  useAnnounceLegacyMigration(visitKey, isLegacyMigrationPending, mode);
  const isCloudOnly = useIsEditorCopilotCloudOnly();
  const surface = getCopilotSurface(mode);
  const conversationScope =
    currentUser?._id && currentEnvironment?._id && workflowSlug
      ? `${currentUser._id}:${currentEnvironment._id}:${workflowKey}`
      : undefined;

  return (
    <CopilotModeContext.Provider value={mode}>
      <LegacyCopilotMigrationContext.Provider value={isLegacyMigrationPending}>
        <CopilotWebChatProvider surface={surface} conversationScope={conversationScope} isWorkflowEditor>
          {children}
          {surface && !isCloudOnly && <CopilotPendingPrompt />}
          {surface === 'popover' && <CopilotPopoverMount />}
        </CopilotWebChatProvider>
      </LegacyCopilotMigrationContext.Provider>
    </CopilotModeContext.Provider>
  );
}
