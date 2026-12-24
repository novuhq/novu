import { expect } from 'chai';
import { extractSlackPlatformEvent, parseSlackBody } from './slack-platform-events';

const linkShared = {
  type: 'event_callback',
  team_id: 'T_ENVELOPE',
  event_id: 'Ev123',
  authorizations: [{ team_id: 'T123' }],
  event: {
    type: 'link_shared',
    channel: 'C1',
    user: 'U1',
    message_ts: '1.2',
    links: [{ domain: 'example.com', url: 'https://example.com/1' }],
  },
};

function interaction(payload: Record<string, unknown>) {
  return { payload: JSON.stringify(payload) };
}

describe('extractSlackPlatformEvent', () => {
  it('reads an Events API event', () => {
    expect(extractSlackPlatformEvent(linkShared)).to.deep.equal({
      id: 'Ev123',
      type: 'link_shared',
      payload: linkShared.event,
      workspaceId: 'T123',
      platformUserId: 'U1',
    });
  });

  it('ignores URL verification and unknown shapes', () => {
    expect(extractSlackPlatformEvent({ type: 'url_verification', challenge: 'x' })).to.equal(null);
    expect(extractSlackPlatformEvent('nope')).to.equal(null);
    expect(extractSlackPlatformEvent({ type: 'event_callback', event: { type: 'x' } })).to.equal(null);
  });

  it('forwards unfurl and modal buttons, not Novu message buttons', () => {
    const unfurl = interaction({
      type: 'block_actions',
      trigger_id: 'TR1',
      team: { id: 'T1' },
      user: { id: 'U7' },
      container: { type: 'message_attachment', is_app_unfurl: true },
      actions: [{ action_id: 'done' }],
    });
    expect(extractSlackPlatformEvent(unfurl)).to.include({
      id: 'block_actions:TR1',
      type: 'block_actions',
      workspaceId: 'T1',
      platformUserId: 'U7',
    });

    const modal = interaction({ type: 'block_actions', trigger_id: 'TR2', container: { type: 'view' }, actions: [] });
    expect(extractSlackPlatformEvent(modal)?.type).to.equal('block_actions');

    const novuButton = interaction({
      type: 'block_actions',
      trigger_id: 'TR3',
      container: { type: 'message', message_ts: '1.2' },
      actions: [{ action_id: 'at:abc' }],
    });
    expect(extractSlackPlatformEvent(novuButton)).to.equal(null);
  });

  it('reads shortcuts and view submissions', () => {
    expect(extractSlackPlatformEvent(interaction({ type: 'shortcut', trigger_id: 'TR4' }))?.type).to.equal('shortcut');
    expect(
      extractSlackPlatformEvent(interaction({ type: 'view_submission', trigger_id: 'TR5', view: { id: 'V1' } }))?.id
    ).to.equal('view_submission:TR5');
  });

  it('reads slash commands', () => {
    expect(
      extractSlackPlatformEvent({ command: '/deploy', text: 'prod', trigger_id: 'TR6', team_id: 'T9', user_id: 'U1' })
    ).to.include({ id: 'slash_command:TR6', type: 'slash_command', workspaceId: 'T9', platformUserId: 'U1' });
  });

  it('reads the user from a user object, and leaves it out when there is none', () => {
    const teamJoin = { type: 'event_callback', event_id: 'Ev9', event: { type: 'team_join', user: { id: 'U9' } } };
    expect(extractSlackPlatformEvent(teamJoin)?.platformUserId).to.equal('U9');

    const channelCreated = { type: 'event_callback', event_id: 'Ev10', event: { type: 'channel_created' } };
    expect(extractSlackPlatformEvent(channelCreated)).to.not.have.property('platformUserId');
  });
});

describe('parseSlackBody', () => {
  it('parses JSON and form bodies', () => {
    expect(parseSlackBody(JSON.stringify(linkShared))).to.deep.equal(linkShared);
    expect(parseSlackBody('command=%2Fdeploy&text=prod')).to.deep.equal({ command: '/deploy', text: 'prod' });
    expect(parseSlackBody('')).to.equal(undefined);
  });
});
