/**
 * @vitest-environment jsdom
 */
import { ApiServiceLevelEnum } from '@novu/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/primitives/tooltip';
import { AuditLogsUpgrade } from './audit-logs-upgrade';

// The real button loads the booking calendar and sends telemetry; here only its label matters.
vi.mock('@/components/billing/contact-sales-button', () => ({
  ContactSalesButton: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
}));

/** The card's text, without the faded preview of the log under it. */
function cardText(apiServiceLevel?: ApiServiceLevelEnum): string {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(
    <MemoryRouter>
      <TooltipProvider>
        <AuditLogsUpgrade edition="cloud" apiServiceLevel={apiServiceLevel} />
      </TooltipProvider>
    </MemoryRouter>
  );
  container.querySelector('[aria-hidden]')?.remove();

  return container.textContent ?? '';
}

describe('the audit logs upgrade card on Cloud', () => {
  it("names the organization's plan", () => {
    expect(cardText(ApiServiceLevelEnum.BUSINESS)).toContain('You’re on theTeamplan');
    expect(cardText(ApiServiceLevelEnum.FREE)).toContain('You’re on theFreeplan');
  });

  it('names no plan while the plan is read again, rather than calling it Free', () => {
    const text = cardText();

    expect(text).not.toContain('You’re on the');
    expect(text).not.toContain('Free');
    expect(text).toContain('Upgrade to Enterprise');
  });
});
