import { setTimeout as delay } from 'node:timers/promises';
import { required } from './environment';

type Message = { ID: string; Created: string; To: { Address: string }[] };

export async function inboxCode(address: string, since: number) {
  const base = new URL(required('E2E_INBOX_URL'));
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) {
    throw new Error('Use HTTPS for the test inbox');
  }
  const read = async (path: string) => {
    const response = await fetch(`${base.href.replace(/\/$/, '')}/api/v1/${path}`, {
      headers: process.env.E2E_INBOX_AUTH ? { Authorization: process.env.E2E_INBOX_AUTH } : {},
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`Test inbox: ${response.status}`);
    return response.json();
  };
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const { messages }: { messages: Message[] } = await read(`search?query=${encodeURIComponent(`to:${address}`)}`);
    const latest = messages.find(
      (message) =>
        Date.parse(message.Created) >= since &&
        message.To.some(({ Address }) => Address.toLowerCase() === address.toLowerCase())
    );
    if (latest) {
      const { Subject, Text } = await read(`message/${encodeURIComponent(latest.ID)}`);
      const code = /\b\d{6}\b/.exec(`${Subject} ${Text}`)?.[0];
      if (code) return code;
    }
    await delay(2000);
  }
  throw new Error('No new verification code for the test recipient within 60 seconds');
}
