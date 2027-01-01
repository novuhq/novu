import { setTimeout as delay } from 'node:timers/promises';
import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { dashboardApi, messages, openDashboard, openMail, searchMail, trigger } from '../../support/box';
import { runToken } from '../../support/environment';

test.describe('Subscribers', { session: 'dashboard', tags: ['full', 'community'] }, () => {
  test('preferences', async ({ app, browser, agent }) => {
    await openDashboard(app, browser);
    const id = `ta-pref-${runToken()}`;
    const email = `${id}@example.com`;
    const path = await browser.evaluate(
      async ({ id, email, api }) => {
        const token = await window.Clerk?.session?.getToken();
        const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
        const dev = (await (await fetch(`${api}/v1/environments`, { headers })).json()).data.find(
          (env: { name: string }) => env.name === 'Development'
        );
        for (const [method, path, body] of [
          ['POST', '/v2/subscribers', { subscriberId: id, email, firstName: 'Pref' }],
          [
            'PATCH',
            `/v2/subscribers/${id}/preferences`,
            { workflowId: 'all-channels-workflow', channels: { email: false } },
          ],
        ] as const) {
          const response = await fetch(`${api}${path}`, {
            method,
            headers: { ...headers, 'Novu-Environment-Id': dev._id },
            body: JSON.stringify(body),
          });
          if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`);
        }
        return `/env/${location.pathname.split('/')[2]}/subscribers`;
      },
      { id, email, api: await dashboardApi(browser) }
    );
    await trigger(browser, { name: 'all-channels-workflow', subscriberId: id, payload: { name: id, skipPush: true } });
    await expect
      .poll(async () => (await messages(browser, id)).length, { timeout: 90_000, intervals: [2000] })
      .toBeGreaterThan(0);
    await delay(15_000);
    expect((await searchMail(browser, `to:${email}`)).count).toBe(0);
    await app.open(path);
    await agent.act('Find subscriber {id} with first name Pref and open their Preferences tab.', { params: { id } });
    await agent.assert('For All channels, Email is off and every other channel is on.');
  });

  test('topics', async ({ app, browser, agent }) => {
    await openDashboard(app, browser);
    const run = runToken();
    const topic = `ta-topic-${run}`;
    await agent.act(
      'Create subscribers ta-{run}-1 and ta-{run}-2 with email addresses ta-{run}-1@example.com and ta-{run}-2@example.com respectively.',
      { params: { run } }
    );
    await agent.act('Create a topic with key {topic} and name ta topic {run}. Add both new subscribers.', {
      params: { topic, run },
    });
    await agent.waitFor('Topic {topic} lists exactly two subscribers: ta-{run}-1 and ta-{run}-2.', {
      params: { topic, run },
    });
    await trigger(browser, { name: 'all-channels-workflow', topic, payload: { name: topic, skipPush: true } });
    const subject = `Bridge email ${topic}`;
    await openMail(app, browser, subject, 2);
    const result = await searchMail(browser, subject);
    expect(result.count).toBe(2);
    expect(result.messages.map((mail) => mail.subject)).toEqual([subject, subject]);
    expect(result.messages.flatMap((mail) => mail.recipients).sort()).toEqual([
      `ta-${run}-1@example.com`,
      `ta-${run}-2@example.com`,
    ]);
    await agent.assert('Mailpit lists both emails for {topic}, one for each subscriber.', { params: { topic } });
  });
});
