import { describe, expect, it } from 'vitest';
import {
  closesDrawerByGoingBack,
  environmentQueryOf,
  repairAuditLogLink,
  showResourceHistoryIn,
} from './use-audit-logs-url-state';

function repaired(search: string) {
  const repair = repairAuditLogLink(new URLSearchParams(search));

  return repair && { search: decodeURIComponent(repair.params.toString()), removedEvents: repair.removedEvents };
}

describe('audit log link repair', () => {
  it('leaves a link the page can read as it is', () => {
    expect(repaired('')).toBeUndefined();
    expect(repaired('events=workflow.updated,member.invited&ip=74.&eventId=abc')).toBeUndefined();
    expect(repaired('events=integration.*,vercel.*,member.invited')).toBeUndefined();
    expect(repaired('range=7d&cursor=next-page')).toBeUndefined();
    expect(repaired('range=custom&from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z')).toBeUndefined();
  });

  it('drops event names the log does not know and keeps every other filter', () => {
    expect(repaired('events=not.real,workflow.updated&ip=74.&eventId=abc&cursor=c')).toEqual({
      search: 'events=workflow.updated&ip=74.&eventId=abc&cursor=c',
      removedEvents: ['not.real'],
    });
  });

  it('drops a kind the log does not record, such as a mistyped one', () => {
    expect(repaired('events=integration.*,integrations.*')).toEqual({
      search: 'events=integration.*',
      removedEvents: ['integrations.*'],
    });
  });

  it('removes the Event filter when none of its names are known', () => {
    expect(repaired('events=workflow.renamed,billing.refunded&range=7d')).toEqual({
      search: 'range=7d',
      removedEvents: ['workflow.renamed', 'billing.refunded'],
    });
  });

  it('sets the URL to the default range when a custom range starts after it ends', () => {
    expect(
      repaired('range=custom&from=2026-12-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z&events=workflow.updated')
    ).toEqual({ search: 'events=workflow.updated', removedEvents: [] });
  });

  it('sets the URL to the default range for a range it cannot read', () => {
    expect(repaired('range=custom&from=yesterday&to=2026-11-01T00:00:00.000Z')).toEqual({
      search: '',
      removedEvents: [],
    });
    expect(repaired('range=2y')).toEqual({ search: '', removedEvents: [] });
    expect(repaired('range=custom')).toEqual({ search: '', removedEvents: [] });
  });

  it('drops a start and end that come without a custom range, since the page ignores them', () => {
    expect(repaired('range=7d&from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z')).toEqual({
      search: 'range=7d',
      removedEvents: [],
    });
  });
});

describe('audit log Environment filter asked for', () => {
  it('asks for the chosen environments, and organization-wide events when Organization is chosen', () => {
    expect(environmentQueryOf([])).toEqual({});
    expect(environmentQueryOf(['env-prod'])).toEqual({ environmentIds: ['env-prod'] });
    expect(environmentQueryOf(['env-prod', 'organization'])).toEqual({
      environmentIds: ['env-prod'],
      organizationWide: true,
    });
    expect(environmentQueryOf(['organization'])).toEqual({ organizationWide: true });
  });
});

describe('audit log resource history', () => {
  it('shows only the resource over the longest range, keeping the page size and the open event', () => {
    const params = new URLSearchParams(
      'events=workflow.updated&actor=id:user-1&sources=api&ip=74.&environment=env-prod,organization&range=24h&cursor=c&limit=20&eventId=e1'
    );

    showResourceHistoryIn(params, 'payment-failed');

    expect(decodeURIComponent(params.toString())).toBe('limit=20&eventId=e1&resourceId=payment-failed&range=12m');
  });

  it('replaces a custom range too', () => {
    const params = new URLSearchParams('range=custom&from=2026-11-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z');

    showResourceHistoryIn(params, 'wf-1');

    expect(params.toString()).toBe('resourceId=wf-1&range=12m');
  });
});

describe('audit log drawer history entry', () => {
  const openedFrom = { auditDrawerOpenedFrom: 'events=workflow.updated&limit=20' };

  it('closes by going back from the entry it added, while the list behind it is unchanged', () => {
    expect(
      closesDrawerByGoingBack(openedFrom, new URLSearchParams('events=workflow.updated&limit=20&eventId=e2'))
    ).toBe(true);
  });

  it('stays on the new list once the filters or the page changed while it was open', () => {
    expect(closesDrawerByGoingBack(openedFrom, new URLSearchParams('events=member.invited&limit=20&eventId=e2'))).toBe(
      false
    );
    expect(
      closesDrawerByGoingBack(openedFrom, new URLSearchParams('events=workflow.updated&limit=20&cursor=c&eventId=e2'))
    ).toBe(false);
  });

  it('stays when the drawer was opened by a link rather than from the list', () => {
    expect(closesDrawerByGoingBack(null, new URLSearchParams('eventId=e2'))).toBe(false);
    expect(closesDrawerByGoingBack({ other: true }, new URLSearchParams('eventId=e2'))).toBe(false);
  });
});
