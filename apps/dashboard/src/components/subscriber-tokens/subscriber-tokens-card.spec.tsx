/**
 * @vitest-environment jsdom
 */
import { EnvironmentTypeEnum, type IEnvironment } from '@novu/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SubscriberTokensCard } from './subscriber-tokens-card';

vi.mock('@/hooks/use-has-permission', () => ({ useHasPermission: () => () => true }));

const LOCKED = { requiredAt: '2026-12-10T00:00:00.000Z', lockedAt: '2026-12-10T00:00:00.000Z' };

function environment(type: EnvironmentTypeEnum, subscriberTokens?: IEnvironment['subscriberTokens']): IEnvironment {
  return {
    _id: `env_${type}`,
    name: type === EnvironmentTypeEnum.PROD ? 'Production' : 'Development',
    identifier: 'app_1',
    type,
    subscriberTokens,
  } as IEnvironment;
}

function render(env: IEnvironment): string {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });

  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SubscriberTokensCard environment={env} />
    </QueryClientProvider>
  );
}

const hasSwitch = (html: string) => html.includes('role="switch"');

describe('Signed subscriber tokens card', () => {
  it('states the rule and offers the setup prompt on a locked Production, with nothing to switch', () => {
    const html = render(environment(EnvironmentTypeEnum.PROD, LOCKED));

    expect(hasSwitch(html)).toBe(false);
    expect(html).toContain('Required');
    expect(html).toContain('Copy setup prompt');
  });

  it('lets a Development environment turn tokens on to test the setup before Production', () => {
    expect(hasSwitch(render(environment(EnvironmentTypeEnum.DEV)))).toBe(true);
  });

  it('keeps the switch for a Production environment that is migrating', () => {
    const html = render(environment(EnvironmentTypeEnum.PROD));

    expect(hasSwitch(html)).toBe(true);
    expect(html).not.toContain('Copy setup prompt');
  });
});
