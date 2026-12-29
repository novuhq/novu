import type { IAuditEvent, IAuditEventChange } from '@novu/shared';
import { summarizeUserAgent } from './audit-log-format';

/** Saves the drawer shows before "Show N more saves". */
export const VISIBLE_SAVES = 2;

/** One save of a merged update, as the drawer lists it. */
export type AuditSaveItem = {
  id: string;
  occurredAt: string;
  /** The browser it was made in, when it isn't the one the row names. */
  browser?: string;
  changes: IAuditEventChange[];
};

/**
 * What the drawer shows of a merged update's saves: each of them; that they weren't kept, for a merged update recorded
 * before they were; or nothing, for an event that isn't a run of several saves.
 */
export type AuditSavesView =
  | { kind: 'none' }
  | { kind: 'not-kept'; count: number }
  | { kind: 'saves'; saves: AuditSaveItem[] };

export function auditSavesViewOf(event: Pick<IAuditEvent, 'run' | 'saves' | 'userAgent'>): AuditSavesView {
  const count = event.run?.saves ?? 0;
  const saves = event.saves ?? [];

  if (saves.length > 1) {
    return {
      kind: 'saves',
      saves: saves.map((save) => ({
        id: save.id,
        occurredAt: save.occurredAt,
        changes: save.changes,
        ...(save.userAgent && save.userAgent !== event.userAgent
          ? { browser: summarizeUserAgent(save.userAgent) }
          : {}),
      })),
    };
  }

  return saves.length === 0 && count > 1 ? { kind: 'not-kept', count } : { kind: 'none' };
}

/** The saves the drawer shows at once, and those behind "Show N more saves". */
export function savesShownOf(saves: AuditSaveItem[]): { shown: AuditSaveItem[]; rest: AuditSaveItem[] } {
  return { shown: saves.slice(0, VISIBLE_SAVES), rest: saves.slice(VISIBLE_SAVES) };
}

/**
 * Whether a read event answers a link's id: it is the event the link names, or the merged update that holds the save
 * the link names. The drawer shows no other event, so an answer to an earlier link never stands in for the open one.
 */
export function answersEventId(event: Pick<IAuditEvent, 'id' | 'saves'> | undefined, eventId: string | null): boolean {
  return Boolean(event && eventId && (event.id === eventId || event.saves?.some((save) => save.id === eventId)));
}
