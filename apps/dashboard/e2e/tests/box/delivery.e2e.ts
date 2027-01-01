import { setTimeout as delay } from 'node:timers/promises';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { messages, openDashboard, openMail, searchMail, trigger } from '../../support/box';
import { runToken } from '../../support/environment';

test.describe('Delivery', { session: 'dashboard', tags: ['full'] }, () => {
  test('every channel', { tags: ['pr-smoke'] }, async ({ app, browser, agent }) => {
    await openDashboard(app, browser);
    const name = `ta-${runToken()}`;
    const { activity } = await trigger(browser, { name: 'all-channels-workflow', payload: { name, skipPush: false } });
    await openMail(app, browser, name, 4);
    await agent.waitFor(
      'Mailpit is searching for {name} and shows Bridge email {name}, Bridge SMS for {name}, Bridge push for {name} and Bridge chat for {name}.',
      { params: { name } }
    );
    await app.screenshot('mailpit-search');
    await app.open(activity);
    await agent.act('Open the single All channels run filtered by transaction in the Activity Feed.');
    await agent.assert(
      'The payload name is {name}. All five steps (in-app, email, SMS, push and chat) completed or sent. None failed or were skipped.',
      { params: { name } }
    );
  });

  test('delay and custom step', async ({ app, browser, agent }) => {
    await openDashboard(app, browser);
    const name = `ta-${runToken()}`;
    const code = `CODE-${name.toUpperCase()}`;
    const started = Date.now();
    const { activity } = await trigger(browser, { name: 'delay-custom-workflow', payload: { name } });
    await openMail(app, browser, code);
    const mail = await searchMail(browser, code);
    expect(mail.count).toBe(1);
    expect(Date.parse(mail.messages[0].created) - started).toBeGreaterThanOrEqual(4500);
    expect(mail.messages[0].subject).toBe(`Bridge code ${code}`);
    await agent.act('Open the only email in the Mailpit results.');
    await agent.waitFor('The email says Your code is {code}.', { params: { code } });
    await app.open(activity);
    await agent.act('Open the delay-custom-workflow run filtered by transaction.');
    await agent.assert('The delay, compute custom step and email completed in that order.');
  });

  test('digest merges 3 triggers', { tags: ['pr-smoke'] }, async ({ app, browser, agent }) => {
    await openDashboard(app, browser);
    const run = `ta-${runToken()}`;
    for (const n of [1, 2, 3]) {
      await trigger(browser, { name: 'digest-workflow', payload: { run, n } });
    }
    const query = `Bridge digest ${run}`;
    await openMail(app, browser, query);
    await delay(10_000);
    const mail = await searchMail(browser, query);
    expect(mail.count).toBe(1);
    expect(mail.messages[0].subject).toBe(`${query}: 3 events`);
    await agent.act('Open the single digest in the Mailpit search results.');
    await agent.assert('The digest for {run} lists events 1, 2 and 3 in its body.', { params: { run } });
  });

  test('throttle', async ({ app, browser, agent }) => {
    await openDashboard(app, browser);
    const run = `ta-${runToken()}`;
    const subscriberId = `${run}-sub`;
    const send = (n: number) => trigger(browser, { name: 'throttle-workflow', subscriberId, payload: { run, n } });
    const { activity } = await send(1);
    await delay(1500);
    await send(2);
    await expect
      .poll(async () => (await messages(browser, subscriberId)).length, { timeout: 90_000, intervals: [2000] })
      .toBeGreaterThan(0);
    await delay(10_000);
    const delivered = await messages(browser, subscriberId);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].content).toContain(`${run} #1`);
    await app.open(activity.split('?')[0]);
    await agent.assert(
      'Activity Feed shows two throttle-workflow runs for {subscriberId}. One sent its in-app message; the other was throttled.',
      { params: { subscriberId } }
    );
  });
});
