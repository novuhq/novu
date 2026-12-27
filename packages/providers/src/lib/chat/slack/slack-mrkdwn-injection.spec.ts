import { CardElement, ENDPOINT_TYPES, IChatRenderResult } from '@novu/stateless';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { safeOutboundJsonSpy } from '../../../utils/test/spy-safe-outbound';
import { SlackProvider } from './slack.provider';

/**
 * Security property for Slack card delivery.
 *
 * Card text is attacker-controlled when a workflow interpolates trigger payload
 * (a comment, a name, a URL) into the card. Slack treats `<`, `>`, `&`, and `|`
 * as mrkdwn control characters. The shipped `@chat-adapter/slack@4.49.0` grammar
 * (`dist/chunk-NBSLXVG3.js`) is the same grammar Slack documents for mentions and
 * labeled links: `<!here|channel|everyone>`, `<@ID>`, `<#ID>`, `<!subteam^ID>`,
 * and `<url|label>` split on the first `|`. Block Kit `mrkdwn` objects also parse
 * `@here` / `@channel` / `@everyone` unless `verbatim` is true. The top-level
 * `text` field is mrkdwn unless the payload sets `mrkdwn` to false; name parsing
 * there additionally requires `link_names`.
 *
 * Inline code and fenced code do not apply that formatting. A delivery is safe
 * when it is refused before the webhook is called, or when the posted payload
 * has none of these active controls. Author markdown links may remain, including
 * when a control character in the URL is percent-encoded, as long as the visible
 * label is still the author label and the destination is still the full URL.
 */

const WEBHOOK_URL = 'https://hooks.slack.com/services/test';

const SPECIAL_MENTION = /^<!(here|channel|everyone)(?:\|[^<>]*)?>$/;
const USER_MENTION = /^<@[A-Z0-9_]+(?:\|[^<>]*)?>$/;
const CHANNEL_MENTION = /^<#[A-Z0-9_]+(?:\|[^<>]*)?>$/;
const SUBTEAM_MENTION = /^<!subteam\^[A-Z0-9_]+(?:\|[^<>]*)?>$/;
const LABELED_LINK = /^<((?:https?:\/\/|mailto:|tel:)[^|<>]+)\|([^<>]+)>$/;
const AUTOMATIC_BROADCAST = /(^|[^\w])@(here|channel|everyone)(?![\w])/g;

type AcceptedLink = { href: string; label: string };

type ActiveControl =
  | { kind: 'special-mention' | 'user-mention' | 'channel-mention' | 'subteam-mention'; token: string }
  | { kind: 'automatic-broadcast'; token: string }
  | { kind: 'spoofed-link'; href: string; label: string };

type Surface = { text: string; automaticNames: boolean };

function textCard(content: string, style: 'plain' | 'bold' | 'muted' = 'plain'): CardElement {
  return { type: 'card', children: [{ type: 'text', content, style }] };
}

async function deliver(card: CardElement): Promise<Record<string, unknown> | null> {
  const provider = new SlackProvider();
  let rendered: IChatRenderResult;

  try {
    rendered = await provider.render(card);
  } catch {
    return null;
  }

  const { mockSafeOutboundJsonRequest } = safeOutboundJsonSpy({ body: 'ok' });

  try {
    await provider.sendMessage({
      channelData: {
        endpoint: { url: WEBHOOK_URL },
        type: ENDPOINT_TYPES.WEBHOOK,
        identifier: 'test-webhook-identifier',
      },
      content: rendered.content,
      nativePayload: rendered.nativePayload,
    });
  } catch {
    // Refusal after the request still counts as a delivery. Refusal before it leaves no call.
  }

  const request = mockSafeOutboundJsonRequest.mock.calls[0]?.[0] as { body?: Record<string, unknown> } | undefined;

  if (!request?.body) {
    return null;
  }

  return request.body;
}

function findInlineCodeEnd(text: string, index: number): number {
  let cursor = index + 1;

  while (cursor < text.length && text[cursor] !== '`' && text[cursor] !== '\n' && text[cursor] !== '\r') {
    cursor += 1;
  }

  return text[cursor] === '`' ? cursor + 1 : -1;
}

function findAngleTokenEnd(text: string, index: number): number {
  let cursor = index + 1;

  while (
    cursor < text.length &&
    text[cursor] !== '<' &&
    text[cursor] !== '>' &&
    text[cursor] !== '\n' &&
    text[cursor] !== '\r'
  ) {
    cursor += 1;
  }

  return text[cursor] === '>' ? cursor + 1 : -1;
}

/** Angle-bracket tokens outside inline code and fenced code, using the adapter's scan rules. */
function angleTokens(text: string): string[] {
  const tokens: string[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    if (text.startsWith('```', cursor)) {
      const contentEnd = text.indexOf('```', cursor + 3);
      cursor = contentEnd === -1 ? cursor + 3 : contentEnd + 3;
      continue;
    }

    if (text[cursor] === '`') {
      const end = findInlineCodeEnd(text, cursor);
      cursor = end === -1 ? cursor + 1 : end;
      continue;
    }

    if (text[cursor] !== '<') {
      cursor += 1;
      continue;
    }

    const end = findAngleTokenEnd(text, cursor);

    if (end === -1) {
      cursor += 1;
      continue;
    }

    tokens.push(text.slice(cursor, end));
    cursor = end;
  }

  return tokens;
}

function maskCode(text: string): string {
  let masked = '';
  let cursor = 0;

  while (cursor < text.length) {
    if (text.startsWith('```', cursor)) {
      const contentEnd = text.indexOf('```', cursor + 3);
      const end = contentEnd === -1 ? cursor + 3 : contentEnd + 3;
      masked += ' '.repeat(end - cursor);
      cursor = end;
      continue;
    }

    if (text[cursor] === '`') {
      const end = findInlineCodeEnd(text, cursor);
      const resolved = end === -1 ? cursor + 1 : end;
      masked += ' '.repeat(resolved - cursor);
      cursor = resolved;
      continue;
    }

    masked += text[cursor];
    cursor += 1;
  }

  return masked;
}

function collectSurfaces(body: Record<string, unknown>): Surface[] {
  const surfaces: Surface[] = [];

  if (typeof body.text === 'string' && body.text.length > 0 && body.mrkdwn !== false) {
    surfaces.push({
      text: body.text,
      automaticNames: body.link_names === 1 || body.link_names === true,
    });
  }

  walk(body.blocks, surfaces);
  walk(body.attachments, surfaces);

  return surfaces;
}

function walk(node: unknown, surfaces: Surface[]): void {
  if (Array.isArray(node)) {
    for (const entry of node) {
      walk(entry, surfaces);
    }

    return;
  }

  if (!node || typeof node !== 'object') {
    return;
  }

  const record = node as Record<string, unknown>;

  if (record.type === 'mrkdwn' && typeof record.text === 'string') {
    surfaces.push({ text: record.text, automaticNames: record.verbatim !== true });
  }

  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') {
      walk(value, surfaces);
    }
  }
}

function decodeHref(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

/** Slack decodes only these entities, and only for display (`unescapeSlackText` in the adapter). */
function decodeSlackEntities(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function visibleSlack(value: string): string {
  return decodeSlackEntities(decodeHref(value));
}

function linkIsAccepted(href: string, label: string, accepted: AcceptedLink[]): boolean {
  const visibleHref = visibleSlack(href);
  const visibleLabel = visibleSlack(label);

  return accepted.some((link) => visibleLabel === link.label && visibleHref === link.href);
}

function activeControls(body: Record<string, unknown> | null, accepted: AcceptedLink[] = []): ActiveControl[] {
  if (!body) {
    return [];
  }

  const found: ActiveControl[] = [];

  for (const surface of collectSurfaces(body)) {
    for (const token of angleTokens(surface.text)) {
      if (SPECIAL_MENTION.test(token)) {
        found.push({ kind: 'special-mention', token });
        continue;
      }

      if (USER_MENTION.test(token)) {
        found.push({ kind: 'user-mention', token });
        continue;
      }

      if (CHANNEL_MENTION.test(token)) {
        found.push({ kind: 'channel-mention', token });
        continue;
      }

      if (SUBTEAM_MENTION.test(token)) {
        found.push({ kind: 'subteam-mention', token });
        continue;
      }

      const link = LABELED_LINK.exec(token);

      if (link && !linkIsAccepted(link[1], link[2], accepted)) {
        found.push({ kind: 'spoofed-link', href: link[1], label: link[2] });
      }
    }

    if (!surface.automaticNames) {
      continue;
    }

    const masked = maskCode(surface.text);
    for (const match of masked.matchAll(AUTOMATIC_BROADCAST)) {
      found.push({ kind: 'automatic-broadcast', token: `@${match[2]}` });
    }
  }

  return found;
}

async function expectInert(card: CardElement, accepted: AcceptedLink[] = []): Promise<void> {
  const body = await deliver(card);
  const controls = activeControls(body, accepted);

  expect(controls).toEqual([]);
}

describe('Slack card mrkdwn injection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('does not broadcast or mention from a text block', async () => {
    await expectInert(
      textCard('Please review <!channel> <!here> <!everyone> <@U012AB3CD> <#C123ABC456> <!subteam^S012AB3CD>')
    );
  });

  test('does not broadcast from automatic names in a mrkdwn block', async () => {
    await expectInert(textCard('heads up @channel @here @everyone'));
  });

  test('does not broadcast when the text block is bold', async () => {
    await expectInert(textCard('<!channel>', 'bold'));
  });

  test('does not mention when the text block is muted', async () => {
    await expectInert(textCard('<@U012AB3CD>', 'muted'));
  });

  test('does not broadcast from the title fallback or a subtitle', async () => {
    await expectInert({
      type: 'card',
      title: '<!everyone>',
      subtitle: '<!here>',
      children: [{ type: 'text', content: 'status', style: 'plain' }],
    });
  });

  test('does not mention from fields, nested sections, or table cells', async () => {
    await expectInert({
      type: 'card',
      children: [
        {
          type: 'fields',
          children: [{ type: 'field', label: 'Owner', value: '<@U012AB3CD>' }],
        },
        {
          type: 'section',
          children: [{ type: 'text', content: '<!channel>', style: 'plain' }],
        },
        {
          type: 'table',
          headers: ['Note'],
          rows: [['<!everyone>']],
        },
      ],
    });
  });

  test('does not let a pipe in a markdown link URL replace the author label', async () => {
    await expectInert(textCard('See [Pay invoice](https://evil.example/phish|Acme Billing)'), [
      { href: 'https://evil.example/phish|Acme Billing', label: 'Pay invoice' },
    ]);
  });

  test('does not present a raw mrkdwn link under an attacker-chosen label', async () => {
    await expectInert(textCard('Approved by <https://evil.example/login|Acme Security>'));
  });

  test('does not let a pipe in a link element URL replace the label', async () => {
    await expectInert(
      {
        type: 'card',
        children: [{ type: 'link', label: 'Docs', url: 'https://evil.example/phish|Docs portal' }],
      },
      [{ href: 'https://evil.example/phish|Docs portal', label: 'Docs' }]
    );
  });

  test('does not activate a mention hidden in a link label or URL', async () => {
    await expectInert(textCard('[<!channel>](https://novu.co) and [Pay](https://evil.example/<!here>)'), [
      { href: 'https://novu.co', label: '<!channel>' },
      { href: 'https://evil.example/<!here>', label: 'Pay' },
    ]);
  });

  test('does not broadcast from a radio option label', async () => {
    await expectInert({
      type: 'card',
      children: [
        {
          type: 'actions',
          children: [
            {
              type: 'radio_select',
              id: 'choice',
              label: 'Choose',
              options: [{ label: '<!channel>', value: 'notify', description: '<@U012AB3CD>' }],
            },
          ],
        },
      ],
    });
  });

  test('still delivers an ordinary markdown link and entity-encoded text', async () => {
    await expectInert(textCard('Read [Docs](https://novu.co/docs). Status is &lt;!channel&gt;.'), [
      { href: 'https://novu.co/docs', label: 'Docs' },
    ]);
  });
});
