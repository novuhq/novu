/**
 * @vitest-environment jsdom
 */
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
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
