/**
 * @vitest-environment jsdom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLogsRefresh } from './audit-logs-refresh';

vi.mock('@/hooks/use-fetch-audit-events', () => ({ useRefreshAuditLog: () => async () => undefined }));

// Every update goes through act(), so React applies it before each check.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

/** The label as it shows for the list's read time, 0 while the list has none. */
function render(updatedAt: number): string {
  act(() => root?.render(<AuditLogsRefresh updatedAt={updatedAt} />));

  return container.textContent ?? '';
}

describe('the audit log Refresh label', () => {
  it('shows nothing before the list was read the first time', () => {
    expect(render(0)).toBe('');
  });

  it("keeps the last page's time while another filter's first page loads, so the header doesn't jump", () => {
    expect(render(Date.now())).toContain('Updated just now');
    // The list shows the last page in place of the new one, which has no read time yet.
    expect(render(0)).toContain('Updated just now');
  });
});
