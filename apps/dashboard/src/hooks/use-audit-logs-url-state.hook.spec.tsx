/**
 * @vitest-environment jsdom
 */
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, type NavigateFunction, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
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

/** The Audit logs page with what a test drives: the drawer's link, and the browser's Back. */
type DrawerPage = {
  pathname: string;
  search: string;
  /** How the page got to its link: `PUSH` for a new history entry, `REPLACE` in place, `POP` for Back. */
  navigationType: string;
  urlState: ReturnType<typeof useAuditLogsUrlState>;
  navigate: NavigateFunction;
};

function AuditLogsDrawerPage({ onRender }: { onRender: (page: DrawerPage) => void }) {
  const urlState = useAuditLogsUrlState();
  const { pathname, search } = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  onRender({ pathname, search, navigationType, urlState, navigate });

  return null;
}

/** Opens the log on the last of the links, as a browser tab whose history holds them all. */
async function openLog(history: string[]): Promise<() => DrawerPage> {
  let latest: DrawerPage | undefined;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(
      <MemoryRouter initialEntries={history} initialIndex={history.length - 1}>
        <AuditLogsDrawerPage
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
