/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { buildInboxSetupPrompt } from './inbox-setup-prompt';

describe('the Inbox setup prompt', () => {
  it('teaches no subscriber id or hash where subscriber tokens are enabled', () => {
    const prompt = buildInboxSetupPrompt('app_1', { auth: 'token' });

    expect(prompt).not.toContain('subscriberHash=');
    expect(prompt).not.toContain('subscriber="SUBSCRIBER_ID"');
  });

  it('teaches no token source where tokens are not enabled', () => {
    for (const auth of ['hash', 'none'] as const) {
      expect(buildInboxSetupPrompt('app_1', { auth })).not.toContain('tokenEndpoint');
    }
  });

  it('teaches no subscriber hash where the Inbox does not check one', () => {
    expect(buildInboxSetupPrompt('app_1', { auth: 'none' })).not.toContain('subscriberHash');
  });
});
