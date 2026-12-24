import { AGENT_SETUP_FUNNEL_EVENTS, type AgentSetupProgress, AgentSetupStepEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';

import { AgentSetupFunnelService } from './agent-setup-funnel.service';

const ACTOR = { organizationId: 'org-1', userId: 'user-1' };

function makeService({ cacheEnabled = true }: { cacheEnabled?: boolean } = {}) {
  const store = new Map<string, string>();
  const cache = {
    cacheEnabled: () => cacheEnabled,
    get: sinon.stub().callsFake(async (key: string) => store.get(key) ?? null),
    set: sinon.stub().callsFake(async (key: string, value: string) => {
      store.set(key, value);

      return 'OK';
    }),
    setIfNotExist: sinon.stub().callsFake(async (key: string, value: string) => {
      if (store.has(key)) return null;
      store.set(key, value);

      return 'OK';
    }),
  };
  const analytics = { track: sinon.stub() };
  const logger = { setContext: sinon.stub(), warn: sinon.stub() };
  const make = () => new AgentSetupFunnelService(cache as never, analytics as never, logger as never);

  return { service: make(), make, cache, analytics, logger };
}

const NOW = '2026-12-23T12:00:00.000Z';
const STEP_AT = '2026-12-23T10:00:00.000Z';

// As the API builds it: the progress has no time for the step that an app loaded the Inbox.
function progressWith(completed: AgentSetupStepEnum[], extra: Partial<AgentSetupProgress> = {}): AgentSetupProgress {
  return {
    steps: Object.values(AgentSetupStepEnum).map((id) => {
      if (!completed.includes(id)) return { id, status: 'pending' as const };

      return id === AgentSetupStepEnum.INBOX_LOADED
        ? { id, status: 'completed' as const }
        : { id, status: 'completed' as const, completedAt: STEP_AT };
    }),
    workflows: [],
    ...extra,
  };
}

describe('AgentSetupFunnelService', () => {
  let clock: sinon.SinonFakeTimers;

  beforeEach(() => {
    clock = sinon.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
  });

  afterEach(() => {
    clock.restore();
  });

  it('sends the prompt event with the path and the coding agent', async () => {
    const { service, analytics } = makeService();

    await service.choosePath(ACTOR, { path: 'dashboard-prompt', codingAgent: 'claude-code' });

    expect(analytics.track.calledOnce).to.equal(true);
    expect(analytics.track.firstCall.args).to.deep.equal([
      AGENT_SETUP_FUNNEL_EVENTS.PROMPT_COPIED,
      'user-1',
      { _organization: 'org-1', setupPath: 'dashboard-prompt', codingAgent: 'claude-code' },
    ]);
  });

  it('sends no prompt event for manual setup, and later events carry the manual path', async () => {
    const { service, analytics } = makeService();

    await service.choosePath(ACTOR, { path: 'manual' });
    expect(analytics.track.called).to.equal(false);

    await service.progressRead(ACTOR, progressWith([AgentSetupStepEnum.INBOX_LOADED]));

    expect(analytics.track.calledOnce).to.equal(true);
    expect(analytics.track.firstCall.args[0]).to.equal(AGENT_SETUP_FUNNEL_EVENTS.INBOX_LOADED);
    expect(analytics.track.firstCall.args[2].setupPath).to.equal('manual');
  });

  it('sends each event once per organization, also from another API instance', async () => {
    const { service, make, analytics } = makeService();

    await service.agentSignedIn(ACTOR);
    await service.agentSignedIn(ACTOR);
    await make().agentSignedIn({ ...ACTOR, userId: 'user-2' });

    expect(analytics.track.callCount).to.equal(1);

    await service.agentSignedIn({ organizationId: 'org-2', userId: 'user-3' });

    expect(analytics.track.callCount).to.equal(2);
  });

  it('asks the cache once for an event it already sent', async () => {
    const { service, cache } = makeService();
    const progress = progressWith([AgentSetupStepEnum.INBOX_LOADED]);

    await service.progressRead(ACTOR, progress);
    await service.progressRead(ACTOR, progress);

    expect(cache.setIfNotExist.callCount).to.equal(1);
  });

  it('sends the steps the progress shows as done, with when they happened', async () => {
    const { service, analytics } = makeService();

    await service.progressRead(
      ACTOR,
      progressWith([AgentSetupStepEnum.WORKFLOWS_CREATED, AgentSetupStepEnum.INBOX_LOADED], {
        workflows: [
          { workflowId: 'a', name: 'A' },
          { workflowId: 'b', name: 'B' },
        ],
        firstNotification: { deliveredAt: '2026-12-23T10:05:00.000Z', subject: 'Hello', body: 'Private' },
      })
    );

    const sent = analytics.track.getCalls().map((call) => [call.args[0], call.args[2]]);

    expect(sent).to.deep.equal([
      [
        AGENT_SETUP_FUNNEL_EVENTS.WORKFLOWS_CREATED,
        {
          _organization: 'org-1',
          setupPath: 'unknown',
          time: Date.parse(STEP_AT),
          completedAt: STEP_AT,
          workflowCount: 2,
        },
      ],
      // Novu has no time for this step, so the event has the time it is sent at.
      [AGENT_SETUP_FUNNEL_EVENTS.INBOX_LOADED, { _organization: 'org-1', setupPath: 'unknown' }],
      [
        AGENT_SETUP_FUNNEL_EVENTS.FIRST_NOTIFICATION_DELIVERED,
        {
          _organization: 'org-1',
          setupPath: 'unknown',
          time: Date.parse('2026-12-23T10:05:00.000Z'),
          completedAt: '2026-12-23T10:05:00.000Z',
        },
      ],
    ]);
  });

  it('gives Mixpanel no time for a step that is too old for it, or in the future', async () => {
    const { service, analytics } = makeService();

    await service.progressRead(
      ACTOR,
      progressWith([], {
        steps: [
          { id: AgentSetupStepEnum.WORKFLOWS_CREATED, status: 'completed', completedAt: '2026-06-01T10:00:00.000Z' },
        ],
        firstNotification: { deliveredAt: '2026-12-24T10:00:00.000Z' },
      })
    );

    expect(analytics.track.getCalls().map((call) => call.args[2])).to.deep.equal([
      { _organization: 'org-1', setupPath: 'unknown', completedAt: '2026-06-01T10:00:00.000Z', workflowCount: 0 },
      { _organization: 'org-1', setupPath: 'unknown', completedAt: '2026-12-24T10:00:00.000Z' },
    ]);
  });

  it('sends the event at the next call when the setup path could not be read', async () => {
    const { service, cache, analytics } = makeService();
    cache.get.onFirstCall().rejects(new Error('redis is down'));

    await service.agentSignedIn(ACTOR);
    expect(analytics.track.called).to.equal(false);
    expect(cache.setIfNotExist.called).to.equal(false);

    await service.agentSignedIn(ACTOR);
    expect(analytics.track.calledOnce).to.equal(true);
  });

  it('does not infer the agent sign-in from the progress', async () => {
    const { service, analytics } = makeService();

    await service.progressRead(ACTOR, progressWith([AgentSetupStepEnum.SIGNED_IN]));

    expect(analytics.track.called).to.equal(false);
  });

  it('sends nothing without a cache', async () => {
    const { service, analytics } = makeService({ cacheEnabled: false });

    await service.choosePath(ACTOR, { path: 'copied-prompt' });
    await service.agentSignedIn(ACTOR);

    expect(analytics.track.called).to.equal(false);
  });

  it('keeps a cache failure from the caller', async () => {
    const { service, cache, analytics, logger } = makeService();
    cache.setIfNotExist.rejects(new Error('redis is down'));

    await service.agentSignedIn(ACTOR);

    expect(analytics.track.called).to.equal(false);
    expect(logger.warn.calledOnce).to.equal(true);
  });
});
