/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import {
  buildInboxSnippet,
  buildInstallCommand,
  describeInboxSnippet,
  describeTokenRoute,
  type InboxSnippetInput,
  MANUAL_SETUP_FRAMEWORKS,
  manualSetupIdentity,
  splitAtFilledValues,
} from './manual-setup-frameworks';

const subscriberIdentity: InboxSnippetInput['identity'] = {
  kind: 'subscriberId',
  jsxProp: (subscriberId) => `subscriberId="${subscriberId}"`,
  objectProp: "subscriber: 'YOUR_SUBSCRIBER_ID',",
};

const tokenIdentity: InboxSnippetInput['identity'] = {
  kind: 'token',
  jsxProp: () => 'tokenEndpoint="/api/novu-token"',
  objectProp: "tokenEndpoint: '/api/novu-token',",
};

const input: InboxSnippetInput = {
  applicationIdentifier: 'cGY4FPjq5VtT',
  subscriberId: '6838227ab3',
  identity: subscriberIdentity,
};

const framework = (id: string) => {
  const found = MANUAL_SETUP_FRAMEWORKS.find((candidate) => candidate.id === id);

  if (!found) throw new Error(`No framework ${id}`);

  return found;
};

describe('manual setup frameworks', () => {
  it('lists the frameworks in the order of the picker, Next.js first', () => {
    expect(MANUAL_SETUP_FRAMEWORKS.map((item) => item.label)).toEqual([
      'Next.js',
      'React',
      'Remix',
      'Svelte',
      'Angular',
      'JavaScript',
    ]);
  });

  it('builds the install command of each package manager', () => {
    expect(buildInstallCommand(framework('nextjs'), 'npm', 'subscriberId')).toBe('npm install @novu/nextjs');
    expect(buildInstallCommand(framework('remix'), 'yarn', 'subscriberId')).toBe('yarn add @novu/react');
    expect(buildInstallCommand(framework('angular'), 'pnpm', 'subscriberId')).toBe('pnpm add @novu/js');
  });

  it('also installs the backend package when the Inbox signs users in with tokens', () => {
    expect(buildInstallCommand(framework('react'), 'npm', 'token')).toBe('npm install @novu/react @novu/api');
  });

  it('builds the Next.js code with the Development keys on one line', () => {
    expect(buildInboxSnippet('nextjs', input)).toEqual({
      code: [
        "import { Inbox } from '@novu/nextjs';",
        '',
        'export function Novu() {',
        '  return (',
        '    <Inbox applicationIdentifier="cGY4FPjq5VtT" subscriberId="6838227ab3" />',
        '  );',
        '}',
      ].join('\n'),
      filledValues: ['cGY4FPjq5VtT', '6838227ab3'],
    });
  });

  it('gives React and Remix their own router', () => {
    const react = buildInboxSnippet('react', input).code;
    const remix = buildInboxSnippet('remix', input).code;

    expect(react).toContain("import { useNavigate } from 'react-router-dom';");
    expect(remix).toContain("import { useNavigate } from '@remix-run/react';");
    expect(react).toContain('      routerPush={(path: string) => navigate(path)}');
  });

  it('names the router the React code needs, and what to do with another one', () => {
    const description = describeInboxSnippet('react', 'subscriberId');

    expect(description).toContain('React Router');
    expect(description).toContain('routerPush');
  });

  it('adds the hosts only when they are given, one prop to a line', () => {
    const { code } = buildInboxSnippet('nextjs', {
      ...input,
      backendUrl: 'https://eu.api.novu.co',
      socketUrl: 'wss://eu.ws.novu.co',
    });

    expect(code).toContain(
      [
        '    <Inbox',
        '      applicationIdentifier="cGY4FPjq5VtT"',
        '      subscriberId="6838227ab3"',
        '      backendUrl="https://eu.api.novu.co"',
        '      socketUrl="wss://eu.ws.novu.co"',
        '    />',
      ].join('\n')
    );
  });

  it.each(['svelte', 'angular', 'javascript'] as const)('fills the keys in the %s code', (id) => {
    const { code } = buildInboxSnippet(id, { ...input, backendUrl: 'https://eu.api.novu.co' });

    expect(code).toContain("import { NovuUI } from '@novu/js/ui';");
    expect(code).toContain("applicationIdentifier: 'cGY4FPjq5VtT',");
    expect(code).toContain("subscriber: '6838227ab3',");
    expect(code).toContain("backendUrl: 'https://eu.api.novu.co',");
    expect(code).not.toContain('YOUR_');
  });

  it('uses the token route in place of the subscriber id in token mode', () => {
    const jsx = buildInboxSnippet('nextjs', { ...input, identity: tokenIdentity });
    const js = buildInboxSnippet('javascript', { ...input, identity: tokenIdentity });

    expect(jsx.code).toContain('<Inbox applicationIdentifier="cGY4FPjq5VtT" tokenEndpoint="/api/novu-token" />');
    expect(js.code).toContain("tokenEndpoint: '/api/novu-token',");
    expect(jsx.code).not.toContain('6838227ab3');
    expect(jsx.filledValues).toEqual(['cGY4FPjq5VtT']);
    expect(describeInboxSnippet('nextjs', 'token')).toContain('token route');
  });

  it('asks for the token route only when the environment refuses a plain subscriber id', () => {
    const requiresTokens = { subscriberTokens: { requiredAt: '2026-12-01T00:00:00.000Z' } };

    expect(manualSetupIdentity('token', {}).kind).toBe('subscriberId');
    expect(manualSetupIdentity('token', undefined).kind).toBe('subscriberId');
    expect(manualSetupIdentity('token', {}, false).kind).toBe('subscriberId');
    expect(manualSetupIdentity('token', requiresTokens).kind).toBe('token');
    expect(manualSetupIdentity('token', {}, true).kind).toBe('token');
    // The API does not enforce the requirement while subscriber tokens are off.
    expect(manualSetupIdentity('none', requiresTokens).kind).toBe('subscriberId');
  });

  it('says where the token route goes for each framework', () => {
    expect(describeTokenRoute('nextjs').fileName).toBe('app/api/novu-token/route.ts');
    expect(describeTokenRoute('remix').note).toContain('action');

    for (const framework of MANUAL_SETUP_FRAMEWORKS) {
      expect(describeTokenRoute(framework.id).note).toContain('POST /api/novu-token');
    }

    expect(describeTokenRoute('javascript').note).toContain('backend');
  });

  it.each(['svelte', 'angular'] as const)('removes the Inbox when the %s component closes', (id) => {
    expect(buildInboxSnippet(id, input).code).toMatch(/novu\??\.unmount\(\)/);
  });

  it('cuts the code at the filled-in values', () => {
    expect(splitAtFilledValues('a="KEY" b="ID" c="KEY"', ['KEY', 'ID'])).toEqual([
      { text: 'a="', isFilled: false },
      { text: 'KEY', isFilled: true },
      { text: '" b="', isFilled: false },
      { text: 'ID', isFilled: true },
      { text: '" c="', isFilled: false },
      { text: 'KEY', isFilled: true },
      { text: '"', isFilled: false },
    ]);
    expect(splitAtFilledValues('no keys', ['', 'KEY'])).toEqual([{ text: 'no keys', isFilled: false }]);
  });
});
