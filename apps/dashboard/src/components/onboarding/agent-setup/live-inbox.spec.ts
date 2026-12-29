import type { AgentSetupProgress } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { liveInboxOf } from './live-inbox';

const progress = (inbox?: AgentSetupProgress['inbox']): AgentSetupProgress => ({ steps: [], workflows: [], inbox });

describe('liveInboxOf', () => {
  const environment = { identifier: 'app-id' };

  it('has no live Inbox before the app loads the Inbox', () => {
    expect(liveInboxOf(environment, progress())).toBeUndefined();
    expect(liveInboxOf(environment, undefined)).toBeUndefined();
  });

  it('has no live Inbox when Novu does not know the subscriber or the environment', () => {
    expect(liveInboxOf(environment, progress({ origin: 'http://localhost:3000' }))).toBeUndefined();
    expect(liveInboxOf(undefined, progress({ subscriberId: 'user-1' }))).toBeUndefined();
  });

  it('opens the Inbox of the app: its subscriber, context and theme', () => {
    const theme = { variables: { colorPrimary: '#dd2450' }, fontFamily: 'Inter' };

    expect(liveInboxOf(environment, progress({ subscriberId: 'user-1', context: { tenant: 'acme' }, theme }))).toEqual({
      applicationIdentifier: 'app-id',
      subscriberId: 'user-1',
      context: { tenant: 'acme' },
      theme,
    });
  });
});
