import { testServer } from '@novu/testing';
import {
  SubscriberSessionAuthCount,
  SubscriberSessionAuthStatsService,
} from '../../shared/services/subscriber-session-auth-stats.service';

/** Session counts of the last two UTC days, summed per auth method and client so a run across midnight still matches. */
export async function sessionCounts(environmentId: string): Promise<SubscriberSessionAuthCount[]> {
  const byDay = await testServer.getService(SubscriberSessionAuthStatsService).countByDay(environmentId, 2);
  if (!byDay) {
    throw new Error('Subscriber session stats are unavailable');
  }

  const totals = new Map<string, SubscriberSessionAuthCount>();
  for (const row of byDay.flatMap((day) => day.counts)) {
    const key = `${row.authMethod}|${row.client}`;
    const total = totals.get(key);
    totals.set(key, total ? { ...total, count: total.count + row.count } : { ...row });
  }

  return [...totals.values()];
}
