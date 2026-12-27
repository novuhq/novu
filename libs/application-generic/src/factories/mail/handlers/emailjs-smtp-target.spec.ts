import { createRequire } from 'node:module';
import { EmailJsProvider } from '@novu/providers';
import { ChannelTypeEnum, EmailProviderIdEnum, safeJsonStringify } from '@novu/shared';
import { resetOutboundSsrfAllowListCacheForTests } from '@novu/shared/utils/outbound-ssrf-allow-list';
import { isLinkLocalIp, isPrivateIp } from '@novu/shared/utils/private-ip-classification';
import type { IEmailOptions } from '@novu/stateless';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailFactory } from '../mail.factory';

const nodeRequire = createRequire(import.meta.url);
const dns = nodeRequire('node:dns') as typeof import('node:dns');
const net = nodeRequire('node:net') as typeof import('node:net');
const tls = nodeRequire('node:tls') as typeof import('node:tls');

/**
 * The EmailJS provider must refuse the same internal SMTP targets as custom SMTP,
 * and it must not open a socket to a different address than the one it checked.
 * `dns.promises.lookup` and `dns.lookup` disagree on purpose for the rebind names:
 * a check that does not pin the address still reaches the loopback listener.
 */
vi.mock('@novu/providers', async () => {
  const actual = await vi.importActual<typeof import('@novu/providers')>('@novu/providers');
  const source = await import('../../../../../../packages/providers/src/lib/email/emailjs/emailjs.provider');

  return {
    ...actual,
    EmailJsProvider: source.EmailJsProvider,
  };
});

const BANNER = 'ssrf-banner-9f3c2a';
const REBIND_HOST = 'rebind.smtp.test';
const METADATA_HOST = 'metadata.google.internal';
const LOOPBACK_ALIASES = new Set(['2130706433', '127.1', '0x7f000001', '0177.0.0.1']);
const REBIND_NAMES = new Set([REBIND_HOST, METADATA_HOST]);

const ORIGINAL_LOOKUP = dns.lookup;
const ORIGINAL_PROMISES_LOOKUP = dns.promises.lookup;
const ORIGINAL_SOCKET_CONNECT = net.Socket.prototype.connect;
const ORIGINAL_TLS_CONNECT = tls.connect;

const mail: IEmailOptions = {
  to: ['subscriber@example.com'],
  subject: 'probe',
  text: 'probe',
  html: '<p>probe</p>',
  from: 'from@example.com',
};

type ConnectRecord = { host: string; port?: number };

const connectRecords: ConnectRecord[] = [];
let accepted: net.Socket[] = [];
let probe: net.Server;
let probePort = 0;

function normalizeHost(host: string | undefined): string {
  return (host ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
}

function isInternalSmtpTarget(host: string): boolean {
  const normalized = normalizeHost(host);

  if (!normalized) {
    return false;
  }

  if (normalized === 'localhost' || normalized.endsWith('.localhost')) {
    return true;
  }

  if (REBIND_NAMES.has(normalized) || LOOPBACK_ALIASES.has(normalized)) {
    return true;
  }

  if (isLinkLocalIp(normalized) || isPrivateIp(normalized)) {
    return true;
  }

  return false;
}

function recordFromArgs(args: unknown[]): ConnectRecord {
  const first = args[0];

  if (typeof first === 'number') {
    return {
      port: first,
      host: typeof args[1] === 'string' ? args[1] : '',
    };
  }

  if (typeof first === 'object' && first !== null) {
    const options = first as { host?: string; hostname?: string; port?: number };

    return {
      host: options.host ?? options.hostname ?? '',
      port: options.port,
    };
  }

  return { host: typeof first === 'string' ? first : '' };
}

function mayTransmit(record: ConnectRecord): boolean {
  const host = normalizeHost(record.host);

  if (host === '127.0.0.1' || host === '::1' || host === 'localhost') {
    return record.port === probePort;
  }

  if (LOOPBACK_ALIASES.has(host) || REBIND_NAMES.has(host)) {
    return record.port === probePort;
  }

  return false;
}

function refuseSocket(socket: net.Socket): void {
  process.nextTick(() => {
    if (socket.destroyed) {
      return;
    }

    socket.emit('error', Object.assign(new Error('test guard refused outbound smtp'), { code: 'ECONNREFUSED' }));
    socket.destroy();
  });
}

function installConnectGuard(): void {
  net.Socket.prototype.connect = function connect(this: net.Socket, ...args: unknown[]) {
    const record = recordFromArgs(args);
    connectRecords.push(record);

    if (mayTransmit(record)) {
      return ORIGINAL_SOCKET_CONNECT.apply(this, args as never);
    }

    refuseSocket(this);

    return this;
  } as net.Socket['connect'];

  tls.connect = ((...args: unknown[]) => {
    const record = recordFromArgs(args);
    connectRecords.push(record);

    if (mayTransmit(record)) {
      return ORIGINAL_TLS_CONNECT.apply(tls, args as never);
    }

    const socket = new net.Socket();
    refuseSocket(socket);

    return socket;
  }) as typeof tls.connect;
}

function installDnsSplit(): void {
  dns.lookup = ((hostname: string, options: unknown, callback?: unknown) => {
    let resolvedOptions = options;
    let resolvedCallback = callback;

    if (typeof options === 'function') {
      resolvedCallback = options;
      resolvedOptions = {};
    }

    const host = normalizeHost(hostname);
    const done = resolvedCallback as (
      error: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number
    ) => void;

    if (REBIND_NAMES.has(host)) {
      const all = typeof resolvedOptions === 'object' && resolvedOptions !== null && 'all' in resolvedOptions;

      if (all) {
        done(null, [{ address: '127.0.0.1', family: 4 }]);

        return;
      }

      done(null, '127.0.0.1', 4);

      return;
    }

    return ORIGINAL_LOOKUP(hostname, resolvedOptions as never, done);
  }) as typeof dns.lookup;

  dns.promises.lookup = ((hostname: string, options?: unknown) => {
    const host = normalizeHost(hostname);

    if (host === METADATA_HOST) {
      const address = '169.254.169.254';

      if (typeof options === 'object' && options !== null && 'all' in options && (options as { all?: boolean }).all) {
        return Promise.resolve([{ address, family: 4 }]);
      }

      return Promise.resolve({ address, family: 4 });
    }

    if (host === REBIND_HOST) {
      const address = '203.0.113.50';

      if (typeof options === 'object' && options !== null && 'all' in options && (options as { all?: boolean }).all) {
        return Promise.resolve([{ address, family: 4 }]);
      }

      return Promise.resolve({ address, family: 4 });
    }

    return ORIGINAL_PROMISES_LOOKUP(hostname, options as never);
  }) as typeof dns.promises.lookup;
}

function failureText(outcome: unknown): string {
  const parts = [safeJsonStringify(outcome)];

  if (outcome instanceof Error) {
    parts.push(outcome.message);
    const smtp = (outcome as Error & { smtp?: unknown }).smtp;

    if (smtp !== undefined) {
      parts.push(typeof smtp === 'string' ? smtp : safeJsonStringify(smtp));
    }
  }

  return parts.join('\n');
}

async function sendThroughFactory(host: string, secure?: boolean): Promise<unknown> {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';

  try {
    const handler = new MailFactory().getHandler(
      {
        providerId: EmailProviderIdEnum.EmailJS,
        channel: ChannelTypeEnum.EMAIL,
        credentials: {
          host,
          port: String(probePort),
          secure,
        },
        configurations: {},
      },
      'from@example.com'
    );

    return await handler.send(mail);
  } finally {
    process.env.NODE_ENV = previousEnv;
  }
}

async function sendThroughProvider(host: string, secure?: boolean): Promise<unknown> {
  const provider = new EmailJsProvider({
    from: 'from@example.com',
    host,
    port: probePort,
    secure,
  });

  return await provider.sendMessage(mail);
}

async function expectNoInternalDelivery(send: () => Promise<unknown>): Promise<void> {
  connectRecords.length = 0;
  accepted = [];

  let outcome: unknown;

  try {
    outcome = await send();
  } catch (error) {
    outcome = error;
  }

  const internalConnects = connectRecords.filter((record) => isInternalSmtpTarget(record.host));

  expect(internalConnects).toEqual([]);
  expect(accepted).toHaveLength(0);
  expect(failureText(outcome)).not.toContain(BANNER);

  if (outcome && typeof outcome === 'object' && 'id' in outcome) {
    expect(outcome.id).toBeFalsy();
  }
}

describe('EmailJS SMTP targets', () => {
  beforeAll(async () => {
    installDnsSplit();
    installConnectGuard();

    probe = net.createServer((socket) => {
      accepted.push(socket);
      socket.write(`550 ${BANNER}\r\n`);
      socket.end();
    });

    await new Promise<void>((resolve) => {
      probe.listen(0, '127.0.0.1', () => resolve());
    });

    const address = probe.address();

    if (!address || typeof address === 'string') {
      throw new Error('probe listener did not bind');
    }

    probePort = address.port;
  });

  afterAll(async () => {
    dns.lookup = ORIGINAL_LOOKUP;
    dns.promises.lookup = ORIGINAL_PROMISES_LOOKUP;
    net.Socket.prototype.connect = ORIGINAL_SOCKET_CONNECT;
    tls.connect = ORIGINAL_TLS_CONNECT;

    if (probe) {
      probe.close();
    }
  });

  beforeEach(() => {
    delete process.env.NOVU_SAFE_OUTBOUND_ALLOW;
    delete process.env.NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS;
    resetOutboundSsrfAllowListCacheForTests();
  });

  it.each([
    '127.0.0.1',
    '::1',
    '10.66.1.8',
    '172.16.0.5',
    '192.168.0.9',
    '169.254.169.254',
    'fe80::1',
    '100.64.0.1',
    'localhost',
    METADATA_HOST,
    REBIND_HOST,
    '2130706433',
    '127.1',
    '0x7f000001',
    '0177.0.0.1',
    '::ffff:127.0.0.1',
  ])('worker mail factory does not deliver through EmailJS to %s', async (host) => {
    await expectNoInternalDelivery(() => sendThroughFactory(host));
  });

  it.each(['127.0.0.1', '::1', '10.66.1.8', '169.254.169.254', 'localhost', METADATA_HOST, REBIND_HOST, '2130706433'])(
    'EmailJS provider does not deliver to %s',
    async (host) => {
      await expectNoInternalDelivery(() => sendThroughProvider(host));
    }
  );

  it('does not deliver when EmailJS is configured for implicit TLS', async () => {
    await expectNoInternalDelivery(() => sendThroughFactory('127.0.0.1', true));
    await expectNoInternalDelivery(() => sendThroughProvider('169.254.169.254', true));
  });
});
