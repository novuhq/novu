import { expect } from 'chai';
import {
  buildDefaultWelcomeMessage,
  normalizeWelcomeMessage,
  resolveWelcomeMessageText,
} from './agent-welcome-message';

describe('agent welcome message', () => {
  describe('normalizeWelcomeMessage', () => {
    it('keeps null as off', () => {
      expect(normalizeWelcomeMessage(null)).to.equal(null);
    });

    it('turns blank text into undefined, which unsets the field and goes back to the default', () => {
      expect(normalizeWelcomeMessage('')).to.equal(undefined);
      expect(normalizeWelcomeMessage('   \n ')).to.equal(undefined);
    });

    it('trims custom text', () => {
      expect(normalizeWelcomeMessage('  Hello there  ')).to.equal('Hello there');
    });
  });

  describe('buildDefaultWelcomeMessage', () => {
    it('greets with the agent name', () => {
      expect(buildDefaultWelcomeMessage('Ops Bot')).to.equal("Hi, I'm Ops Bot! How can I help you today?");
    });

    it('falls back when the name is blank', () => {
      expect(buildDefaultWelcomeMessage('  ')).to.equal("Hi, I'm your assistant! How can I help you today?");
    });
  });

  describe('resolveWelcomeMessageText', () => {
    it('returns null when the welcome is off', () => {
      expect(resolveWelcomeMessageText({ welcomeMessage: null, agentName: 'Ops Bot' })).to.equal(null);
    });

    it('falls back to the default when never set', () => {
      expect(resolveWelcomeMessageText({ agentName: 'Ops Bot' })).to.equal(
        "Hi, I'm Ops Bot! How can I help you today?"
      );
    });

    it('prefers the custom text', () => {
      expect(resolveWelcomeMessageText({ welcomeMessage: 'Welcome aboard!', agentName: 'Ops Bot' })).to.equal(
        'Welcome aboard!'
      );
    });
  });
});
