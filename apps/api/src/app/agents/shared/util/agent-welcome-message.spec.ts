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
    it('uses the name and description', () => {
      expect(buildDefaultWelcomeMessage('Ops Bot', 'I help with on-call questions')).to.equal(
        "Hi, I'm Ops Bot. I help with on-call questions. Send me a message to get started."
      );
    });

    it('does not double the description punctuation', () => {
      expect(buildDefaultWelcomeMessage('Ops Bot', 'I help with on-call!')).to.equal(
        "Hi, I'm Ops Bot. I help with on-call! Send me a message to get started."
      );
    });

    it('works without a description', () => {
      expect(buildDefaultWelcomeMessage('Ops Bot')).to.equal("Hi, I'm Ops Bot. Send me a message to get started.");
    });
  });

  describe('resolveWelcomeMessageText', () => {
    it('returns null when the welcome is off', () => {
      expect(resolveWelcomeMessageText({ welcomeMessage: null, agentName: 'Ops Bot' })).to.equal(null);
    });

    it('falls back to the default when never set', () => {
      expect(resolveWelcomeMessageText({ agentName: 'Ops Bot' })).to.equal(
        "Hi, I'm Ops Bot. Send me a message to get started."
      );
    });

    it('prefers the custom text', () => {
      expect(resolveWelcomeMessageText({ welcomeMessage: 'Welcome aboard!', agentName: 'Ops Bot' })).to.equal(
        'Welcome aboard!'
      );
    });
  });
});
