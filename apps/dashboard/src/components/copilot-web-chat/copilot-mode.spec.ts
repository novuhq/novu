import { EnvironmentTypeEnum, ResourceOriginEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  advanceVisitCopilotMode,
  getCopilotSurface,
  getEditorCopilotAccess,
  isPendingCopilotMode,
  resolveCopilotMode,
} from './copilot-mode';

describe('getEditorCopilotAccess', () => {
  const visit = {
    environmentType: EnvironmentTypeEnum.DEV,
    workflow: { origin: ResourceOriginEnum.NOVU_CLOUD },
    isAiWorkflowGenerationEnabled: true,
    isWorkflowsPageEnabled: true,
    liveMode: 'web-chat-popover' as const,
  };

  it('edits a dashboard workflow in Development', () => {
    expect(getEditorCopilotAccess(visit)).toEqual({ hasCopilot: true, isReadOnly: false });
  });

  it('reads a workflow in Production and a code workflow in Development, with the Workflows page on', () => {
    const readOnly = { hasCopilot: true, isReadOnly: true };

    expect(getEditorCopilotAccess({ ...visit, environmentType: EnvironmentTypeEnum.PROD })).toEqual(readOnly);
    expect(getEditorCopilotAccess({ ...visit, workflow: { origin: ResourceOriginEnum.EXTERNAL } })).toEqual(readOnly);
  });

  it('shows no Copilot outside Development without the Workflows page, or on the legacy Copilot', () => {
    const none = { hasCopilot: false, isReadOnly: false };
    const production = { ...visit, environmentType: EnvironmentTypeEnum.PROD };

    expect(getEditorCopilotAccess({ ...production, isWorkflowsPageEnabled: false })).toEqual(none);
    expect(getEditorCopilotAccess({ ...production, liveMode: 'legacy' })).toEqual(none);
  });

  it('decides nothing until the environment and the workflow load', () => {
    const none = { hasCopilot: false, isReadOnly: false };

    expect(getEditorCopilotAccess({ ...visit, environmentType: undefined })).toEqual(none);
    expect(getEditorCopilotAccess({ ...visit, workflow: undefined })).toEqual(none);
  });
});

const settledWithoutReview = { isPending: false, isError: false, hasPendingChanges: false };

describe('resolveCopilotMode', () => {
  it.each(['legacy', 'web-chat-sidebar', 'web-chat-popover'] as const)(
    'predicts %s from the cached flags until the feature flags are ready',
    (liveMode) => {
      expect(resolveCopilotMode({ isFlagsReady: false, liveMode, legacyChat: settledWithoutReview })).toBe(
        `pending-${liveMode}`
      );
    }
  );

  it('uses the legacy sidebar when the flags ask for it', () => {
    expect(resolveCopilotMode({ isFlagsReady: true, liveMode: 'legacy', legacyChat: settledWithoutReview })).toBe(
      'legacy'
    );
  });

  it.each(['web-chat-sidebar', 'web-chat-popover'] as const)(
    'uses %s when the workflow has no legacy changes to review',
    (liveMode) => {
      expect(resolveCopilotMode({ isFlagsReady: true, liveMode, legacyChat: settledWithoutReview })).toBe(liveMode);
    }
  );

  it.each(['web-chat-sidebar', 'web-chat-popover'] as const)(
    'predicts %s while the legacy chat lookup is pending',
    (liveMode) => {
      expect(
        resolveCopilotMode({
          isFlagsReady: true,
          liveMode,
          legacyChat: { isPending: true, isError: false, hasPendingChanges: false },
        })
      ).toBe(`pending-${liveMode}`);
    }
  );

  it.each(['web-chat-sidebar', 'web-chat-popover'] as const)(
    'keeps the legacy sidebar instead of %s until its unreviewed changes are kept or discarded',
    (liveMode) => {
      expect(
        resolveCopilotMode({
          isFlagsReady: true,
          liveMode,
          legacyChat: { isPending: false, isError: false, hasPendingChanges: true },
        })
      ).toBe('legacy');
    }
  );

  it('treats a failed legacy chat lookup as nothing to review, even over a cached chat', () => {
    expect(
      resolveCopilotMode({
        isFlagsReady: true,
        liveMode: 'web-chat-popover',
        legacyChat: { isPending: false, isError: true, hasPendingChanges: true },
      })
    ).toBe('web-chat-popover');
  });
});

describe('advanceVisitCopilotMode', () => {
  it.each(['web-chat-sidebar', 'web-chat-popover'] as const)(
    'starts a first visit on %s without awaiting a review when nothing is held',
    (liveMode) => {
      expect(advanceVisitCopilotMode(undefined, liveMode, liveMode, false)).toEqual({
        mode: liveMode,
        isAwaitingLegacyReview: false,
      });
    }
  );

  it.each(['web-chat-sidebar', 'web-chat-popover'] as const)(
    'marks a legacy visit as awaiting its review when the flags ask for %s',
    (liveMode) => {
      expect(advanceVisitCopilotMode(undefined, 'legacy', liveMode, false)).toEqual({
        mode: 'legacy',
        isAwaitingLegacyReview: true,
      });
    }
  );

  it('does not mark a legacy visit as awaiting a review when the flags ask for legacy', () => {
    expect(advanceVisitCopilotMode(undefined, 'legacy', 'legacy', false)).toEqual({
      mode: 'legacy',
      isAwaitingLegacyReview: false,
    });
  });

  it.each(['web-chat-sidebar', 'web-chat-popover'] as const)(
    'moves a visit awaiting its review to %s once the review is done',
    (liveMode) => {
      expect(
        advanceVisitCopilotMode({ mode: 'legacy', isAwaitingLegacyReview: true }, liveMode, liveMode, false)
      ).toEqual({
        mode: liveMode,
        isAwaitingLegacyReview: false,
      });
    }
  );

  it('keeps a visit on the legacy sidebar while its review is still open', () => {
    const awaiting = { mode: 'legacy', isAwaitingLegacyReview: true } as const;

    expect(advanceVisitCopilotMode(awaiting, 'legacy', 'web-chat-sidebar', false)).toBe(awaiting);
  });

  it('keeps a visit on the legacy sidebar when the latest-chat refresh fails, since it cannot confirm the review is done', () => {
    const awaiting = { mode: 'legacy', isAwaitingLegacyReview: true } as const;

    expect(advanceVisitCopilotMode(awaiting, 'web-chat-sidebar', 'web-chat-sidebar', true)).toBe(awaiting);
  });

  it('starts a first visit on the live mode when the latest-chat lookup fails', () => {
    expect(advanceVisitCopilotMode(undefined, 'web-chat-sidebar', 'web-chat-sidebar', true)).toEqual({
      mode: 'web-chat-sidebar',
      isAwaitingLegacyReview: false,
    });
  });

  it('never moves a flag-driven legacy visit mid-visit, so a running generation is not stopped', () => {
    const legacyVisit = { mode: 'legacy', isAwaitingLegacyReview: false } as const;

    expect(advanceVisitCopilotMode(legacyVisit, 'web-chat-sidebar', 'web-chat-sidebar', false)).toBe(legacyVisit);
  });

  it('keeps a web-chat visit on its mode when the flags change mid-visit', () => {
    const webChatVisit = { mode: 'web-chat-sidebar', isAwaitingLegacyReview: false } as const;

    expect(advanceVisitCopilotMode(webChatVisit, 'web-chat-popover', 'web-chat-popover', false)).toBe(webChatVisit);
  });
});

describe('isPendingCopilotMode', () => {
  it.each(['pending-legacy', 'pending-web-chat-sidebar', 'pending-web-chat-popover'] as const)(
    'reports %s as not resolved yet',
    (mode) => {
      expect(isPendingCopilotMode(mode)).toBe(true);
    }
  );

  it.each(['legacy', 'web-chat-sidebar', 'web-chat-popover'] as const)('reports %s as resolved', (mode) => {
    expect(isPendingCopilotMode(mode)).toBe(false);
  });
});

describe('getCopilotSurface', () => {
  it('shows web chat in the sidebar or the popover once the visit resolved to it', () => {
    expect(getCopilotSurface('web-chat-sidebar')).toBe('sidebar');
    expect(getCopilotSurface('web-chat-popover')).toBe('popover');
  });

  it.each(['legacy', 'pending-legacy', 'pending-web-chat-sidebar', 'pending-web-chat-popover', null] as const)(
    'has no web-chat surface for %s',
    (mode) => {
      expect(getCopilotSurface(mode)).toBe(null);
    }
  );
});
