import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Novu } from '../../../novu';
import { SubscriptionNotAllowedError } from '../../../utils/errors';
import { NovuUI } from '../../novuUI';
import { createFakeNovu } from '../../testing/fakes';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('Subscription when subscribing is refused', () => {
  it('passes the refusal to onCreateError and offers Subscribe again', async () => {
    const refusal = new SubscriptionNotAllowedError('billing:acme', undefined);
    const create = vi.fn(async () => ({ error: refusal }));
    const novu = createFakeNovu({
      subscriptions: { get: vi.fn(async () => ({ data: null })), create } as unknown as Novu['subscriptions'],
    });
    const novuUI = new NovuUI({ options: { applicationIdentifier: 'app', subscriberId: 'subscriber' }, novu });
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    const onCreateError = vi.fn();
    novuUI.mountComponent({
      name: 'Subscription',
      element: mountPoint,
      props: { topicKey: 'billing:acme', onCreateError },
    });
    const button = () => mountPoint.querySelector<HTMLButtonElement>('.nv-subscriptionButton__button');
    const label = () => mountPoint.querySelector('.nv-subscriptionButtonLabel')?.textContent;
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));

    button()?.click();

    await vi.waitFor(() => expect(onCreateError).toHaveBeenCalledWith(refusal));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    expect(label()).toBe('Subscribe');
    novuUI.unmount();
  });
});
