import { describe, expect, it } from 'vitest';
import { answersEventId, auditSavesViewOf, savesShownOf } from './audit-event-saves-view';

const run = { id: 'run-1', saves: 2, firstSaveAt: '2026-12-15T10:00:00.000Z', lastSaveAt: '2026-12-15T10:00:04.000Z' };
const chrome =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const firefox = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';

describe('the saves of a merged update', () => {
  it('lists each save in the order they were made, with its own changes', () => {
    const view = auditSavesViewOf({
      run,
      userAgent: chrome,
      saves: [
        {
          id: 's1',
          occurredAt: run.firstSaveAt,
          changes: [{ field: 'tags', before: ['a'], after: ['b'] }],
          userAgent: chrome,
        },
        {
          id: 's2',
          occurredAt: run.lastSaveAt,
          changes: [{ field: 'tags', before: ['b'], after: ['a'] }],
          userAgent: chrome,
        },
      ],
    });

    expect(view).toEqual({
      kind: 'saves',
      saves: [
        { id: 's1', occurredAt: run.firstSaveAt, changes: [{ field: 'tags', before: ['a'], after: ['b'] }] },
        { id: 's2', occurredAt: run.lastSaveAt, changes: [{ field: 'tags', before: ['b'], after: ['a'] }] },
      ],
    });
  });

  it('names the browser of a save made in another one than the row names', () => {
    const view = auditSavesViewOf({
      run,
      userAgent: chrome,
      saves: [
        { id: 's1', occurredAt: run.firstSaveAt, changes: [], userAgent: chrome },
        { id: 's2', occurredAt: run.lastSaveAt, changes: [], userAgent: firefox },
      ],
    });

    expect(view.kind === 'saves' && view.saves.map((save) => save.browser)).toEqual([
      undefined,
      'Firefox 133 · Windows',
    ]);
  });

  it("says a merged update recorded before saves were kept didn't keep them", () => {
    expect(auditSavesViewOf({ run: { ...run, saves: 23 } })).toEqual({ kind: 'not-kept', count: 23 });
  });

  it('shows no saves for a single save or an event that is not a run', () => {
    expect(
      auditSavesViewOf({ run: { ...run, saves: 1 }, saves: [{ id: 's1', occurredAt: run.firstSaveAt, changes: [] }] })
    ).toEqual({ kind: 'none' });
    expect(auditSavesViewOf({})).toEqual({ kind: 'none' });
  });

  it('shows two saves and keeps the others behind Show more', () => {
    const saves = ['s1', 's2', 's3', 's4'].map((id) => ({ id, occurredAt: run.firstSaveAt, changes: [] }));
    const { shown, rest } = savesShownOf(saves);

    expect(shown.map((save) => save.id)).toEqual(['s1', 's2']);
    expect(rest.map((save) => save.id)).toEqual(['s3', 's4']);
  });

  it('keeps nothing behind Show more when there are two saves', () => {
    const saves = ['s1', 's2'].map((id) => ({ id, occurredAt: run.firstSaveAt, changes: [] }));

    expect(savesShownOf(saves)).toEqual({ shown: saves, rest: [] });
  });
});

describe('the event a link opens', () => {
  const update = {
    id: 'update-1',
    saves: ['s1', 's2'].map((id) => ({ id, occurredAt: run.firstSaveAt, changes: [] })),
  };

  it('shows the event the link names', () => {
    expect(answersEventId(update, 'update-1')).toBe(true);
  });

  it('shows the merged update that holds the save the link names', () => {
    expect(answersEventId(update, 's2')).toBe(true);
  });

  it("shows no other event's answer in place of the one the link names", () => {
    expect(answersEventId(update, 'event-2')).toBe(false);
    expect(answersEventId({ id: 'event-2' }, 's2')).toBe(false);
    expect(answersEventId(undefined, 'update-1')).toBe(false);
    expect(answersEventId(update, null)).toBe(false);
  });
});
