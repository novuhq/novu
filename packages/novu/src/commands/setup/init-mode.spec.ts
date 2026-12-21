import { describe, expect, it } from 'vitest';
import { resolveInitMode } from './init-mode';

const base = { apiUrl: 'https://api.novu.co' };

describe('novu init modes', () => {
  it('signs an agent in when no mode is given', () => {
    expect(resolveInitMode(base)).toEqual({ name: 'onboarding' });
    expect(resolveInitMode({ ...base, region: 'us' })).toEqual({ name: 'onboarding' });
  });

  it('signs an agent in with --onboarding, and with the onboarding options alone', () => {
    expect(resolveInitMode({ ...base, onboarding: true })).toEqual({ name: 'onboarding' });
    expect(resolveInitMode({ ...base, region: 'eu' }, { region: true })).toEqual({ name: 'onboarding' });
    expect(resolveInitMode({ ...base, dashboardUrl: 'http://localhost:4201' })).toEqual({ name: 'onboarding' });
  });

  it('creates an application with --framework', () => {
    expect(resolveInitMode({ ...base, framework: true })).toEqual({ name: 'framework' });
  });

  it('creates an application for --secret-key or --template without a mode, as older commands expect', () => {
    expect(resolveInitMode({ ...base, secretKey: 'sk' })).toEqual({ name: 'framework' });
    expect(resolveInitMode({ ...base, template: 'chat-sdk' })).toEqual({ name: 'framework' });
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

  it('refuses the onboarding options when it creates an application', () => {
    expect(resolveInitMode({ ...base, secretKey: 'sk', region: 'eu' }, { region: true })).toEqual({
      error: expect.stringContaining('--region cannot be used when creating an application'),
    });
    expect(resolveInitMode({ ...base, framework: true, dashboardUrl: 'http://localhost:4201' })).toEqual({
      error: expect.stringContaining('--dashboard-url cannot be used when creating an application'),
    });
  });
});
