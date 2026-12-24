import type { Browser, WebApp } from '@e2e-dev/web';
import { expect } from 'e2e';

export const communityUrl = 'http://127.0.0.1:14400';
const communityMail = 'http://127.0.0.1:18025';

export async function dashboardApi(browser: Browser) {
  const { origin } = new URL(await browser.url());
  if (origin === communityUrl) return 'http://127.0.0.1:14300';
  if (!/^https:\/\/[a-z0-9-]+\.box\.novu-staging\.co$/.test(origin)) throw new Error('Not a dashboard origin');
  return origin.replace('.box.', '-api.box.');
}

function mailBase(origin?: string) {
  return origin === communityUrl || origin === communityMail ? communityMail : '/mail';
}

type Trigger = {
  name: string;
  payload: Record<string, string | number | boolean>;
  subscriberId?: string;
  topic?: string;
  auth?: 'key' | 'invalid';
};

declare global {
  interface Window {
    Clerk?: { session?: { getToken(): Promise<string | null> } };
  }
}

export async function openDashboard(app: WebApp, browser: Browser) {
  await app.open();
  await expect
    .poll(() => browser.evaluate(() => !!window.Clerk?.session && /^\/env\/[^/]+\/workflows/.test(location.pathname)), {
      timeout: 60_000,
    })
    .toBe(true);
}

export async function trigger(browser: Browser, event: Trigger) {
  return browser.evaluate(
    async ({ event, origin }) => {
      const jwt = await window.Clerk?.session?.getToken();
      if (!jwt) throw new Error('Missing dashboard session');
      const headers = { Authorization: `Bearer ${jwt}` };
      const [environments, user] = await Promise.all(
        ['environments', 'users/me'].map(async (path) => {
          const response = await fetch(`${origin}/v1/${path}`, { headers });
          if (!response.ok) throw new Error(`${path}: ${response.status}`);
          return (await response.json()).data;
        })
      );
      const dev = environments.find((env: { name: string }) => env.name === 'Development');
      if (!dev || !user?._id) throw new Error('Missing Development environment or user');
      const authorization = event.auth === 'invalid' ? 'ApiKey not-a-real-key' : `ApiKey ${dev.apiKeys?.[0]?.key}`;
      const response = await fetch(`${origin}/v1/events/trigger`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(event.auth ? { Authorization: authorization } : { ...headers, 'Novu-Environment-Id': dev._id }),
        },
        body: JSON.stringify({
          name: event.name,
          payload: event.payload,
          to: event.topic
            ? [{ type: 'Topic', topicKey: event.topic }]
            : { subscriberId: event.subscriberId ?? user._id },
        }),
      });
      if (event.auth === 'invalid') return { status: response.status, activity: '' };
      if (!response.ok) throw new Error(`${event.name}: ${response.status}`);
      const id = (await response.json()).data?.transactionId;
      if (!id) throw new Error('Trigger returned no transaction ID');
      const slug = location.pathname.split('/')[2];
      return {
        status: response.status,
        activity: `/env/${slug}/activity/workflow-runs?transactionId=${encodeURIComponent(id)}`,
      };
    },
    { event, origin: await dashboardApi(browser) }
  );
}

export async function messages(browser: Browser, subscriberId = '') {
  return browser.evaluate(
    async ({ subscriberId, api }) => {
      const token = await window.Clerk?.session?.getToken();
      const headers = { Authorization: `Bearer ${token}` };
      const dev = (await (await fetch(`${api}/v1/environments`, { headers })).json()).data.find(
        (env: { name: string }) => env.name === 'Development'
      );
      const id = subscriberId || (await (await fetch(`${api}/v1/users/me`, { headers })).json()).data._id;
      const response = await fetch(
        `${api}/v1/messages?channel=in_app&subscriberId=${encodeURIComponent(id)}&limit=50`,
        {
          headers: { ...headers, 'Novu-Environment-Id': dev._id },
        }
      );
      if (!response.ok) throw new Error(`Messages: ${response.status}`);
      type Message = { subject: string; content: string; createdAt: string };
      const data: Message[] = (await response.json()).data;
      return data.map(({ subject, content, createdAt }) => ({ subject: subject ?? '', content, createdAt }));
    },
    { subscriberId, api: await dashboardApi(browser) }
  );
}

export async function checkInApp(browser: Browser, run: string, firstName: string) {
  const since = Date.now() - 30 * 60_000;
  await expect
    .poll(
      async () =>
        (await messages(browser)).some(
          (message) =>
            message.subject === `In-app ${run}` &&
            message.content === `Hi ${firstName}, in-app ${run}` &&
            Date.parse(message.createdAt) > since
        ),
      { timeout: 60_000, intervals: [2000] }
    )
    .toBe(true);
}

export async function searchMail(browser: Browser, query: string) {
  const mail = mailBase(new URL(await browser.url()).origin);
  return browser.evaluate(
    async ({ query, mail }) => {
      const response = await fetch(`${mail}/api/v1/search?query=${encodeURIComponent(query)}`);
      if (!response.ok) throw new Error(`Mailpit search: ${response.status}`);
      type Mail = { Subject: string; Created: string; To: { Address: string }[] };
      const data: { messages: Mail[]; messages_count: number } = await response.json();
      return {
        count: data.messages_count,
        messages: data.messages.map(({ Subject, Created, To }) => ({
          subject: Subject,
          created: Created,
          recipients: To.map(({ Address }) => Address),
        })),
      };
    },
    { query, mail }
  );
}

export async function openMail(app: WebApp, browser: Browser, query: string, minimum = 1) {
  await expect
    .poll(async () => (await searchMail(browser, query)).count, {
      timeout: 60_000,
      intervals: [2000],
      message: `Mailpit: ${query}`,
    })
    .toBeGreaterThanOrEqual(minimum);
  await app.open(`${mailBase(app.baseUrl)}/search?q=${encodeURIComponent(query)}`);
}
