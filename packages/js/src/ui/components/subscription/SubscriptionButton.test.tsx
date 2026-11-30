import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Novu } from '../../../novu';
import type { TopicSubscription } from '../../../subscriptions';
import { NovuError, SubscriptionNotAllowedError } from '../../../utils/errors';
import { buildSubscriptionIdentifier } from '../../internal';
import { NovuUI } from '../../novuUI';
import { createFakeNovu } from '../../testing/fakes';
import type { AllLocalization, SubscriptionAppearance } from '../../types';

const subscribed = {
  id: 'sub_1',
  identifier: buildSubscriptionIdentifier({ topicKey: 'ticket:1', subscriberId: 'subscriber' }),
  topicKey: 'ticket:1',
} as TopicSubscription;

const mountButton = ({
  createResults,
  localization,
  appearance,
}: {
  createResults: Array<Awaited<ReturnType<Novu['subscriptions']['create']>>>;
  localization?: AllLocalization;
  appearance?: SubscriptionAppearance;
}) => {
  const create = vi.fn(async () => createResults.shift() ?? { data: subscribed });
  const remove = vi.fn(async () => ({ data: undefined }));
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const novu = createFakeNovu({
    subscriptions: {
      get: vi.fn(async () => ({ data: null })),
      create,
      delete: remove,
    } as unknown as Novu['subscriptions'],
    on: ((event: string, listener: (payload: unknown) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);

      return () => {};
    }) as Novu['on'],
  });
  const emit = (event: string, payload: unknown) => {
    for (const listener of listeners.get(event) ?? []) listener(payload);
  };
  const novuUI = new NovuUI({
    options: { applicationIdentifier: 'app', subscriberId: 'subscriber' },
    novu,
    localization,
    appearance,
  });
  const mountPoint = document.createElement('div');
  document.body.appendChild(mountPoint);
  novuUI.mountComponent({ name: 'SubscriptionButton', element: mountPoint, props: { topicKey: 'ticket:1' } });

  const button = () => mountPoint.querySelector<HTMLButtonElement>('.nv-subscriptionButton__button');
  const label = () => mountPoint.querySelector('.nv-subscriptionButtonLabel')?.textContent;
  const icon = () => mountPoint.querySelector('.nv-subscriptionButtonIcon');
  const click = async () => {
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    const calls = create.mock.calls.length + remove.mock.calls.length;
    button()?.click();
    await vi.waitFor(() => expect(create.mock.calls.length + remove.mock.calls.length).toBe(calls + 1));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
  };

  return { novuUI, button, label, icon, click, create, remove, emit };
};

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('the subscription button when subscribing is not allowed', () => {
  const notAllowed = { error: new SubscriptionNotAllowedError('ticket:1', undefined) };

  it('says so, stays clickable, and subscribes on a retry that is allowed', async () => {
    const { novuUI, button, label, icon, click, create } = mountButton({ createResults: [notAllowed] });
    await vi.waitFor(() => expect(label()).toBe('Subscribe'));

    await click();
    expect(label()).toBe('Not allowed');
    expect(icon()?.classList.contains('nv-lock')).toBe(true);
    expect(button()?.disabled).toBe(false);

    await click();
    await vi.waitFor(() => expect(label()).toBe('Unsubscribe'));
    expect(create).toHaveBeenCalledTimes(2);
    novuUI.unmount();
  });

  it('says Subscribe after unsubscribing from a subscription made elsewhere since the refusal', async () => {
    const { novuUI, label, click, remove, emit } = mountButton({ createResults: [notAllowed] });
    await click();
    expect(label()).toBe('Not allowed');

    emit('subscription.create.resolved', { data: subscribed });
    await vi.waitFor(() => expect(label()).toBe('Unsubscribe'));
    await click();

    expect(remove).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(label()).toBe('Subscribe'));
    novuUI.unmount();
  });

  it('keeps saying Subscribe after a failure that is not a refusal', async () => {
    const { novuUI, label, click } = mountButton({ createResults: [{ error: new NovuError('offline', undefined) }] });

    await click();

    expect(label()).toBe('Subscribe');
    novuUI.unmount();
  });

  it('uses the customised label and the notAllowed appearance context', async () => {
    const { novuUI, button, label, click } = mountButton({
      createResults: [notAllowed],
      localization: { 'subscription.notAllowed': 'Ask your admin' },
      appearance: {
        elements: { subscriptionButton__button: ({ notAllowed }) => (notAllowed ? 'refused' : 'allowed') },
      },
    });
    await vi.waitFor(() => expect(button()?.classList.contains('allowed')).toBe(true));

    await click();

    expect(label()).toBe('Ask your admin');
    expect(button()?.classList.contains('refused')).toBe(true);
    novuUI.unmount();
  });
});
