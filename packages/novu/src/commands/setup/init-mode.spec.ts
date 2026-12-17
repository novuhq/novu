import { describe, expect, it } from 'vitest';
import { resolveInitMode } from './init-mode';

const base = { apiUrl: 'https://api.novu.co' };

describe('novu init modes', () => {
  it('creates an application when no mode is given, as before', () => {
    expect(resolveInitMode({ ...base, secretKey: 'sk', template: 'chat-sdk' })).toEqual({ name: 'framework' });
  });

  it('creates an application with --framework', () => {
    expect(resolveInitMode({ ...base, framework: true })).toEqual({ name: 'framework' });
  });

  it('signs an agent in with --onboarding', () => {
    expect(resolveInitMode({ ...base, onboarding: true, token: 'tok' })).toEqual({ name: 'onboarding' });
  });

  it('refuses both modes together', () => {
    expect(resolveInitMode({ ...base, framework: true, onboarding: true })).toEqual({
      error: expect.stringContaining('not both'),
    });
  });

  it('refuses application options with --onboarding', () => {
    expect(resolveInitMode({ ...base, onboarding: true, secretKey: 'sk', template: 'chat-sdk' })).toEqual({
      error: expect.stringContaining('--secret-key and --template cannot be used with --onboarding'),
    });
  });

  it('refuses --token without --onboarding, and says what to run', () => {
    expect(resolveInitMode({ ...base, token: 'tok' })).toEqual({
      error: expect.stringContaining('novu init --onboarding --token'),
    });
  });
});
