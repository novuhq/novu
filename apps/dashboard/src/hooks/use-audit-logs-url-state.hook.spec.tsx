/**
 * @vitest-environment jsdom
 */
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, type NavigateFunction, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { saveToStorage } from '@/utils/local-storage';
import { useAuditLogsUrlState } from './use-audit-logs-url-state';

// The test drives every update through act(), so React applies effects and navigations before each check.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
});

/**
 * Writes back the link it read when it first rendered, in the same update as the page's fix, as the environment
 * provider does when the environments load.
 */
function OldLinkWriter() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const linkAtFirstRender = useRef(`${pathname}${search}`);

  useEffect(() => {
    navigate(linkAtFirstRender.current);
  }, [navigate]);

  return null;
}

function AuditLogsPage({ onSearch }: { onSearch: (search: string) => void }) {
  useAuditLogsUrlState();
  onSearch(useLocation().search);

  return null;
}

/** A shared link whose event the log doesn't know, such as one renamed since. */
const LINK = '/audit-logs?events=not.real&resourceId=r1';

async function open(link: string, { withOldLinkWriter }: { withOldLinkWriter: boolean }): Promise<string> {
  let search = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={[link]}>
        <AuditLogsPage
          onSearch={(value) => {
            search = value;
          }}
        />
        {withOldLinkWriter && <OldLinkWriter />}
      </MemoryRouter>
    );
  });

  return search;
}

describe('the link the Audit logs page fixes', () => {
  it('drops the unknown event name from the URL', async () => {
    expect(await open(LINK, { withOldLinkWriter: false })).toBe('?resourceId=r1');
  });

  it('fixes the link again when another part of the page writes the old one back in the same update', async () => {
    expect(await open(LINK, { withOldLinkWriter: true })).toBe('?resourceId=r1');
  });
});

/** The Audit logs page with what a test drives: the link it keeps its state in, and the browser's Back. */
type LogPage = {
  pathname: string;
  search: string;
  /** How the page got to its link: `PUSH` for a new history entry, `REPLACE` in place, `POP` for Back. */
  navigationType: string;
  urlState: ReturnType<typeof useAuditLogsUrlState>;
  navigate: NavigateFunction;
};

function DrivenAuditLogsPage({ onRender }: { onRender: (page: LogPage) => void }) {
  const urlState = useAuditLogsUrlState();
  const { pathname, search } = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  onRender({ pathname, search, navigationType, urlState, navigate });

  return null;
}

/** Opens the log on the last of the links, as a browser tab whose history holds them all. */
async function openLog(history: string[]): Promise<() => LogPage> {
  let latest: LogPage | undefined;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={history} initialIndex={history.length - 1}>
        <DrivenAuditLogsPage
          onRender={(page) => {
            latest = page;
          }}
        />
      </MemoryRouter>
    );
  });

  return () => {
    if (!latest) {
      throw new Error('the page never rendered');
    }

    return latest;
  };
}

describe("the drawer's history entry", () => {
  it('is added when the drawer opens, so Back closes the drawer and stays on Audit logs', async () => {
    const page = await openLog(['/audit-logs?limit=20']);

    await act(async () => page().urlState.selectEvent('e1'));
    expect(page().navigationType).toBe('PUSH');
    expect(new URLSearchParams(page().search).get('eventId')).toBe('e1');

    await act(async () => {
      void page().navigate(-1);
    });
    expect(page().pathname).toBe('/audit-logs');
    expect(page().search).toBe('?limit=20');
  });

  it('is taken back when the drawer closes, so one Back after it leaves Audit logs', async () => {
    const page = await openLog(['/workflows', '/audit-logs?limit=20']);

    await act(async () => page().urlState.selectEvent('e1'));
    // Another event replaces the entry.
    await act(async () => page().urlState.selectEvent('e2'));
    await act(async () => page().urlState.selectEvent(null));
    expect(page().navigationType).toBe('POP');
    expect(page().search).toBe('?limit=20');

    await act(async () => {
      void page().navigate(-1);
    });
    expect(page().pathname).toBe('/workflows');
  });

  it('stays once the filters changed while the drawer was open, and closing keeps the new filters', async () => {
    const page = await openLog(['/audit-logs?limit=20']);

    await act(async () => page().urlState.selectEvent('e1'));
    await act(async () => page().urlState.setFilters({ actor: 'user-1' }));
    expect(page().navigationType).toBe('REPLACE');

    await act(async () => page().urlState.selectEvent(null));
    const params = new URLSearchParams(page().search);
    expect(page().navigationType).toBe('REPLACE');
    expect(params.get('eventId')).toBeNull();
    expect(params.get('actor')).toBe('user-1');
  });
});

describe("the footer's pages", () => {
  it('are history entries, so Back returns to the page before and leaves Audit logs from the first one', async () => {
    const page = await openLog(['/workflows', '/audit-logs?actor=id:user-1']);

    await act(async () => page().urlState.setCursor('page-2'));
    await act(async () => page().urlState.setCursor('page-3'));
    expect(page().navigationType).toBe('PUSH');
    expect(page().urlState.cursor).toBe('page-3');

    const seenGoingBack: Array<string | undefined> = [];

    for (let step = 0; step < 2; step += 1) {
      await act(async () => {
        void page().navigate(-1);
      });
      seenGoingBack.push(page().urlState.cursor);
      expect(page().urlState.filters.actor).toBe('id:user-1');
    }

    expect(seenGoingBack).toEqual(['page-2', undefined]);

    await act(async () => {
      void page().navigate(-1);
    });
    expect(page().pathname).toBe('/workflows');
  });

  it('keep their size when another is chosen later, so Back shows a page as it was', async () => {
    const page = await openLog(['/audit-logs']);

    await act(async () => page().urlState.setCursor('page-2'));
    await act(async () => page().urlState.openEventOnPage('page-3', 'e1'));
    expect(new URLSearchParams(page().search).get('limit')).toBe('50');

    await act(async () => page().urlState.setCursor('page-4'));
    await act(async () => page().urlState.setLimit(100));
    await act(async () => {
      void page().navigate(-1);
    });

    expect(page().urlState).toMatchObject({ cursor: 'page-3', limit: 50 });
  });
});

describe('the page size', () => {
  it('is 50 until another is chosen, and the chosen one is remembered for the next visit', async () => {
    const firstVisit = await openLog(['/audit-logs?cursor=page-2']);
    expect(firstVisit().urlState.limit).toBe(50);

    await act(async () => firstVisit().urlState.setLimit(100));
    expect(firstVisit().urlState.limit).toBe(100);
    // Another size starts again from the newest events.
    expect(firstVisit().urlState.cursor).toBeUndefined();

    act(() => root?.unmount());
    container?.remove();

    const nextVisit = await openLog(['/audit-logs']);
    expect(nextVisit().urlState.limit).toBe(100);
  });

  it("is the link's when it names one the footer offers, and stays the reader's own otherwise", async () => {
    const page = await openLog(['/audit-logs']);
    await act(async () => page().urlState.setLimit(20));

    for (const [link, limit] of [
      ['/audit-logs?limit=100', 100],
      ['/audit-logs?limit=10', 20],
    ] as const) {
      await act(async () => {
        void page().navigate(link);
      });
      expect(page().urlState.limit, link).toBe(limit);
    }
  });

  it("is 50 when the browser saved a size the footer doesn't offer", async () => {
    saveToStorage('novu-page-sizes', { 'audit-logs-table': 10 }, 'pageSizeMap');

    const page = await openLog(['/audit-logs']);
    expect(page().urlState.limit).toBe(50);
  });
});
