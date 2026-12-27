import { expect } from 'chai';
import { AgentPlatformEnum } from '../enums/agent-platform.enum';
import { inboundWorkspaceIdOf, runWithSlackEventWorkspace } from './slack-event-workspace';

const { SLACK, TEAMS } = AgentPlatformEnum;

describe('inboundWorkspaceIdOf', () => {
  it('uses the workspace the event was delivered for, not the one the author belongs to', async () => {
    const envelope = { type: 'event_callback', team_id: 'T-ENVELOPE', authorizations: [{ team_id: 'T-INSTALLED' }] };

    const workspaceId = await runWithSlackEventWorkspace(SLACK, envelope, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));

      return inboundWorkspaceIdOf(SLACK, { team: 'T-AUTHOR' });
    });

    expect(workspaceId).to.equal('T-INSTALLED');
    expect(inboundWorkspaceIdOf(SLACK, {})).to.equal(undefined);
  });

  it('falls back to the envelope team when no authorization names one', () => {
    const envelope = { type: 'event_callback', team_id: 'T-ENVELOPE', authorizations: [{ team_id: null }] };

    expect(runWithSlackEventWorkspace(SLACK, envelope, () => inboundWorkspaceIdOf(SLACK, {}))).to.equal('T-ENVELOPE');
  });

  it('reads button presses and Teams activities from their own payload', () => {
    const action = { type: 'block_actions', team: { id: 'T-CLICK' } };

    expect(runWithSlackEventWorkspace(SLACK, { payload: '{}' }, () => inboundWorkspaceIdOf(SLACK, action))).to.equal(
      'T-CLICK'
    );
    expect(inboundWorkspaceIdOf(TEAMS, { conversation: { tenantId: 'tenant-1' } })).to.equal('tenant-1');
  });
});
