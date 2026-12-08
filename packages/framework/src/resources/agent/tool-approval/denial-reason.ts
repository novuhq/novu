/** The history role of a ledger entry the platform wrote itself (the activity's sender type). */
const SYSTEM_ROLE = 'system';

/** What the model is told when the platform, not the user, recorded the denial. Told only "denied", it blamed the user. */
const PLATFORM_DENIAL_REASONS = {
  /** The user sent a new message instead of answering, or a human-in-the-loop request timed out. */
  expired: "The approval request closed without the user approving it, so the call didn't run.",
  /** The user approved, then the run was cut off (a Stop) before the call's result was recorded. */
  interrupted:
    'The user approved this call, but it was cut off before its result was recorded, so it may have run. Check before saying what it changed.',
} as const;

/** The approval decisions of a ledger, as the history mappers replay them. */
export interface ApprovalDecisions {
  approvedApprovalIds: Set<string>;
  deniedApprovalIds: Set<string>;
  /** approvalId → the reason of a denial the platform recorded, not the user. */
  platformDenialReasons: Map<string, string>;
}

export function createApprovalDecisions(): ApprovalDecisions {
  return { approvedApprovalIds: new Set(), deniedApprovalIds: new Set(), platformDenialReasons: new Map() };
}

/**
 * Records one decision row. A denial the platform recorded carries a reason, since it denies on the user's behalf both
 * a request they never answered and an approved call that never finished, and the second one may have run. Rows come
 * in ledger order, so an approval is recorded before the platform's denial of it.
 */
export function recordApprovalDecision(
  decisions: ApprovalDecisions,
  decision: { approvalId: string; approved: boolean },
  role: string | undefined
): void {
  if (decision.approved) {
    decisions.approvedApprovalIds.add(decision.approvalId);

    return;
  }

  decisions.deniedApprovalIds.add(decision.approvalId);
  if (role !== SYSTEM_ROLE) return;

  const wasApproved = decisions.approvedApprovalIds.has(decision.approvalId);
  decisions.platformDenialReasons.set(
    decision.approvalId,
    wasApproved ? PLATFORM_DENIAL_REASONS.interrupted : PLATFORM_DENIAL_REASONS.expired
  );
}
