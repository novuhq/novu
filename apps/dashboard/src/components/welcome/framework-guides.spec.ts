/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { nativeGetTokenProp } from '@/utils/subscriber-token-setup';
import { buildCondensedPrompt } from './ai-prompts/condensed-prompt';
import { getFrameworkPrompt } from './ai-prompts/simple-prompt-getter';
import { getFrameworks } from './framework-guides.instructions';
import type { InstallationMethod } from './inbox-framework-guide/types';

const METHODS: InstallationMethod[] = ['cli', 'manual', 'ai-assist'];
const FRAMEWORK_NAMES = ['Next.js', 'React', 'Remix', 'Native', 'Angular', 'JavaScript', 'Vue', 'Svelte'];
const SUBSCRIBER_IDENTITY = ['subscriberId=', 'subscriber:', 'subscriberHash', '--subscriberId', 'NOVU_SUBSCRIBER_ID'];

const ids = { applicationIdentifier: 'app_1', subscriberId: 'sub_1' };

function guideText(installationMethod: InstallationMethod, auth: 'token' | 'hash'): Record<string, string> {
  return Object.fromEntries(
    getFrameworks({ installationMethod, ...ids, auth }).map((framework) => [
      framework.name,
      framework.installSteps
        .map((step) => [step.title, step.description, step.code, step.copyText].join('\n'))
        .join('\n'),
    ])
  );
}

function everyTokenModeText(): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const method of METHODS) {
    for (const [name, text] of Object.entries(guideText(method, 'token'))) {
      texts[`guide ${method} ${name}`] = text;
    }
  }
  for (const frameworkName of FRAMEWORK_NAMES) {
    for (const region of ['us', 'eu'] as const) {
      texts[`prompt ${region} ${frameworkName}`] = getFrameworkPrompt({ frameworkName, ...ids, auth: 'token', region });
    }
    texts[`condensed ${frameworkName}`] = buildCondensedPrompt({ frameworkName, ...ids, auth: 'token' });
  }

  return texts;
}

describe('Inbox framework guides and prompts where subscriber tokens are enabled', () => {
  it('never teach a subscriber id or hash, in any guide or prompt for any framework', () => {
    const leaks = Object.entries(everyTokenModeText()).flatMap(([where, text]) =>
      SUBSCRIBER_IDENTITY.filter((needle) => text.includes(needle)).map((needle) => `${where}: ${needle}`)
    );

    expect(leaks).toEqual([]);
  });

  it('do not offer the CLI, which only knows --subscriberId', () => {
    expect(Object.values(guideText('cli', 'token')).some((text) => text.includes('add-inbox'))).toBe(false);
    expect(Object.values(guideText('cli', 'hash')).every((text) => text.includes('add-inbox'))).toBe(true);
  });

  it('answer a <Subscription> grant request ({ topicKey }) with a topic grant, after an access check', () => {
    for (const [where, text] of Object.entries(everyTokenModeText())) {
      if (!text.includes('subscribers.tokens.create')) continue;
      expect(text, where).toMatch(/topicKey/);
      expect(text, where).toMatch(/tokens\.create\(\s*\{\s*topic: topicKey\s*\}/);
      expect(text, where).toMatch(/status: 403/);
    }
  });

  it('show how to switch the Inbox to another user when the app login changes', () => {
    for (const [where, text] of Object.entries(everyTokenModeText())) {
      if (!text.includes('subscribers.tokens.create')) continue;
      expect(text, where).toMatch(/signOut\(\)/);
      expect(text, where).toMatch(/signIn\(\)/);
    }
  });

  it('install @novu/api on the backend before the manual guide shows the token route', () => {
    for (const [name, text] of Object.entries(guideText('manual', 'token'))) {
      const install = text.indexOf('npm install @novu/api');
      expect(install, name).toBeGreaterThan(-1);
      expect(install, name).toBeLessThan(text.indexOf("from '@novu/api'"));
    }
  });

  it("sign React Native out when the app's token route refuses, and treat other failures as an outage", async () => {
    const source = nativeGetTokenProp('')
      .replace(/^getToken=\{/, '')
      .replace(/\}$/, '');
    const answer = (status: number) =>
      vi.fn(async () => ({ ok: status < 400, status, json: async () => ({ token: 'tok' }) }));
    const run = (fetchMock: ReturnType<typeof answer>) =>
      new Function('fetch', 'authToken', `return (${source})({});`)(fetchMock, 'app-session') as Promise<string | null>;

    await expect(run(answer(200))).resolves.toBe('tok');
    await expect(run(answer(401))).resolves.toBeNull();
    await expect(run(answer(403))).resolves.toBeNull();
    await expect(run(answer(500))).rejects.toThrow('500');
  });

  it('sign React Native in with getToken against an absolute backend URL', () => {
    const texts = everyTokenModeText();
    const native = [texts['guide manual Native'], texts['prompt us Native'], texts['condensed Native']];

    for (const text of native) {
      expect(text).toContain('getToken');
      expect(text).toMatch(/https:\/\/[\w.-]+\/api\/novu-token/);
      expect(text).not.toMatch(/tokenEndpoint[=:] ?["']\//);
    }
  });
});
