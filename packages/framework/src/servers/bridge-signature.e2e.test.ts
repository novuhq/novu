import { createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signNovuRequest } from '@novu/bridge-signature';
import express from 'express';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Client } from '../client';
import { ErrorCodeEnum } from '../constants';
import { agent } from '../resources/agent/agent.resource';
import { createMockBridgeRequest } from '../resources/agent/bridge-request.fixture';
import { workflow } from '../resources/workflow/workflow.resource';
import { serve as serveExpress } from './express';
import { serve as serveHono } from './hono';
import { serve as serveLambda } from './lambda';
import { serve as serveNext } from './next';
import { serve as serveRemix } from './remix';

/*
 * Replays captured `novu-signature` headers against real bridges (design NV-9473 §4 rows 2-8 and 14-16) and writes
 * every exchange to `.artifacts/signature-replay.json`.
 */

const SECRET_KEY = 'sk_test_bridge_signature_e2e';
const BRIDGE_PATH = '/api/novu';
const ARTIFACT = resolve(dirname(fileURLToPath(import.meta.url)), '../../.artifacts/signature-replay.json');

type AdapterName = 'express-raw-body' | 'express-parsed-body' | 'next-app-router' | 'hono' | 'lambda' | 'lambda-base64';
type Mode = 'default' | 'requireSignatureV2' | 'NOVU_REQUIRE_SIGNATURE_V2=true';

interface WireRequest {
  method: 'GET' | 'POST';
  query: Array<[string, string]>;
  body?: string;
  header?: string;
}

interface Exchange {
  status: number;
  code?: string;
  json: Record<string, unknown>;
}

type Send = (request: WireRequest) => Promise<Exchange>;

const transcript: Array<Record<string, unknown>> = [];
const novuApiCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
const servers: Server[] = [];

let novuApiUrl = '';
const bridges = new Map<string, Send>();

const workflows = ['w1', 'w2'].map((id) =>
  workflow(id, async ({ step }) => {
    await step.email('send-email', async () => ({ subject: `Subject ${id}`, body: `Body ${id}` }));
  })
);

function listen(server: Server): Promise<string> {
  servers.push(server);

  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });
}

async function readText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);

  return Buffer.concat(chunks).toString('utf8');
}

function createClient(mode: Mode): Client {
  const options = { secretKey: SECRET_KEY, apiUrl: novuApiUrl, strictAuthentication: true, verbose: false };
  if (mode === 'requireSignatureV2') return new Client({ ...options, requireSignatureV2: true });
  if (mode === 'default') return new Client(options);

  const previous = process.env.NOVU_REQUIRE_SIGNATURE_V2;
  process.env.NOVU_REQUIRE_SIGNATURE_V2 = 'true';
  try {
    return new Client(options);
  } finally {
    if (previous === undefined) delete process.env.NOVU_REQUIRE_SIGNATURE_V2;
    else process.env.NOVU_REQUIRE_SIGNATURE_V2 = previous;
  }
}

function serveOptions(mode: Mode) {
  return {
    client: createClient(mode),
    workflows,
    agents: [agent('support-bot', { onMessage: async () => {} })],
  };
}

function toUrl(origin: string, query: WireRequest['query']): URL {
  const url = new URL(BRIDGE_PATH, origin);
  for (const [name, value] of query) url.searchParams.append(name, value);

  return url;
}

function parseExchange(status: number, text: string): Exchange {
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  return { status, code: typeof json.code === 'string' ? json.code : undefined, json };
}

async function startExpress(mode: Mode, keepRawBody: boolean): Promise<Send> {
  const app = express();
  app.use(
    keepRawBody
      ? express.json({
          verify: (req, _res, buffer) => {
            Object.assign(req, { rawBody: buffer });
          },
        })
      : express.json()
  );
  app.use(BRIDGE_PATH, serveExpress(serveOptions(mode)));
  const origin = await listen(createServer(app));

  return async ({ method, query, body, header }) => {
    const response = await fetch(toUrl(origin, query), {
      method,
      body,
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(header !== undefined && { 'novu-signature': header }),
      },
    });

    return parseExchange(response.status, await response.text());
  };
}

function startNext(mode: Mode): Send {
  const handler = serveNext(serveOptions(mode));

  return async (request) => {
    const response = await handler[request.method](fetchRequest(request) as never, undefined);

    return parseExchange(response.status, await response.text());
  };
}

function fetchRequest({ method, query, body, header }: WireRequest): Request {
  return new Request(toUrl('https://bridge.example.com', query), {
    method,
    body,
    headers: {
      host: 'bridge.example.com',
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...(header !== undefined && { 'novu-signature': header }),
    },
  });
}

function startHono(mode: Mode): Send {
  const app = new Hono();
  app.on(['GET', 'POST'], BRIDGE_PATH, serveHono(serveOptions(mode)));

  return async (request) => {
    const response = await app.fetch(fetchRequest(request));

    return parseExchange(response.status, await response.text());
  };
}

/** An API Gateway REST (v1) proxy event, the body base64-encoded the way API Gateway sends binary media types. */
function startLambda(mode: Mode, base64: boolean): Send {
  const handler = serveLambda(serveOptions(mode));

  return async ({ method, query, body, header }) => {
    const event = {
      httpMethod: method,
      path: BRIDGE_PATH,
      headers: {
        host: 'bridge.example.com',
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(header !== undefined && { 'novu-signature': header }),
      },
      queryStringParameters: Object.fromEntries(query),
      body: body === undefined ? null : base64 ? Buffer.from(body).toString('base64') : body,
      isBase64Encoded: base64 && body !== undefined,
    };
    const result = await handler(event as never);

    return parseExchange(result.statusCode, result.body);
  };
}

async function bridge(adapter: AdapterName, mode: Mode): Promise<Send> {
  const key = `${adapter}:${mode}`;
  let send = bridges.get(key);
  if (!send) {
    if (adapter === 'next-app-router') send = startNext(mode);
    else if (adapter === 'hono') send = startHono(mode);
    else if (adapter === 'lambda' || adapter === 'lambda-base64') send = startLambda(mode, adapter === 'lambda-base64');
    else send = await startExpress(mode, adapter === 'express-raw-body');
    bridges.set(key, send);
  }

  return send;
}

/** What Novu sends (execute-framework-request / bridge-executor): the params it sets, in its order, then the body. */
async function novuRequest(
  method: 'GET' | 'POST',
  params: Array<[string, string]>,
  body?: unknown
): Promise<Required<Pick<WireRequest, 'header'>> & WireRequest> {
  const url = toUrl('https://bridge.example.com', params);
  const text = body === undefined ? undefined : JSON.stringify(body);
  const header = await signNovuRequest({
    secretKeys: [SECRET_KEY],
    request: { method, url, signedParams: params.map(([name]) => name), body: text },
  });

  return { method, query: params, body: text, header };
}

/** What Novu before v2 sent: `t` and one `v1` over `t.body`, `{}` for a GET. */
function legacyV1Header(body: string | undefined): string {
  const t = Date.now();
  const v1 = createHmac('sha256', SECRET_KEY)
    .update(`${t}.${body ?? '{}'}`)
    .digest('hex');

  return `t=${t},v1=${v1}`;
}

function stripV2(header: string): string {
  return header
    .split(',')
    .filter((field) => !field.startsWith('v2=') && !field.startsWith('q='))
    .join(',');
}

function executeEvent(workflowId: string, action: 'execute' | 'preview') {
  return {
    action,
    workflowId,
    stepId: 'send-email',
    subscriber: {},
    state: [],
    payload: {},
    controls: {},
    context: {},
    env: { name: 'Development', type: 'dev' },
  };
}

const executeParams = (workflowId: string, action: 'execute' | 'preview' = 'execute'): Array<[string, string]> => [
  ['action', action],
  ['environmentType', 'dev'],
  ['workflowId', workflowId],
  ['stepId', 'send-email'],
  ['jobId', 'job-1'],
];

const previewParams = (workflowId: string): Array<[string, string]> => [
  ['action', 'preview'],
  ['environmentType', 'dev'],
  ['workflowId', workflowId],
  ['stepId', 'send-email'],
  ['layoutId', 'undefined'],
  ['skipLayoutRendering', 'false'],
];

const discoverParams: Array<[string, string]> = [
  ['action', 'discover'],
  ['environmentType', 'dev'],
];

interface Expectation {
  status: number;
  code?: string;
}

interface Row {
  row: string;
  name: string;
  mode?: Mode;
  request: () => Promise<WireRequest>;
  expect: Expectation | Partial<Record<AdapterName, Expectation>>;
  check?: (exchange: Exchange) => void;
}

const ok: Expectation = { status: 200 };
const mismatch: Expectation = { status: 401, code: ErrorCodeEnum.SIGNATURE_MISMATCH_ERROR };
const v2Required: Expectation = { status: 401, code: ErrorCodeEnum.SIGNATURE_VERSION_INVALID_ERROR };

const rows: Row[] = [
  {
    row: 'legit',
    name: 'GET discover',
    request: () => novuRequest('GET', discoverParams),
    expect: ok,
    check: (exchange) => expect((exchange.json.workflows as unknown[]).length).toBe(2),
  },
  {
    row: 'legit',
    name: 'POST execute',
    request: () => novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute')),
    expect: ok,
    check: (exchange) => expect(exchange.json.outputs).toMatchObject({ subject: 'Subject w1' }),
  },
  {
    row: 'legit',
    name: 'POST preview',
    request: () => novuRequest('POST', previewParams('w1'), executeEvent('w1', 'preview')),
    expect: ok,
    check: (exchange) => expect(exchange.json.outputs).toMatchObject({ subject: 'Subject w1' }),
  },
  {
    row: 'legit',
    name: 'POST agent-event',
    request: () =>
      novuRequest(
        'POST',
        [
          ['action', 'agent-event'],
          ['agentId', 'support-bot'],
          ['event', 'onMessage'],
        ],
        createMockBridgeRequest({
          agentId: 'support-bot',
          replyUrl: `${novuApiUrl}/v1/agents/support-bot/reply`,
          eventsUrl: `${novuApiUrl}/v1/agents/events/ingest`,
        })
      ),
    expect: ok,
    check: (exchange) => expect(exchange.json).toEqual({ status: 'ack' }),
  },
  {
    row: 'legit',
    name: 'POST trigger: the body cannot pick another workflow than the query names',
    request: () =>
      novuRequest(
        'POST',
        [
          ['action', 'trigger'],
          ['workflowId', 'w1'],
        ],
        { workflowId: 'w2', to: 'subscriber-1', payload: {} }
      ),
    expect: ok,
    check: () => expect(novuApiCalls.filter((call) => call.path === '/v1/events/trigger').at(-1)?.body.name).toBe('w1'),
  },
  {
    row: 'legit',
    name: 'GET health-check stays unsigned',
    request: async () => ({ method: 'GET', query: [['action', 'health-check']] }),
    expect: ok,
  },
  {
    row: 'missing',
    name: 'no novu-signature header',
    request: async () => {
      const { header: _header, ...request } = await novuRequest('GET', discoverParams);

      return request;
    },
    expect: { status: 401, code: ErrorCodeEnum.SIGNATURE_NOT_FOUND_ERROR },
  },
  {
    row: 'removed',
    name: 'a validly signed GET action=code is no longer served',
    request: () =>
      novuRequest('GET', [
        ['action', 'code'],
        ['workflowId', 'w1'],
      ]),
    expect: { status: 400, code: ErrorCodeEnum.INVALID_ACTION_ERROR },
  },
  {
    row: '2',
    name: 'GET discover header replayed as action=code&workflowId=w1',
    request: async () => {
      const { header } = await novuRequest('GET', discoverParams);

      return {
        method: 'GET',
        query: [
          ['action', 'code'],
          ['workflowId', 'w1'],
        ],
        header,
      };
    },
    expect: mismatch,
  },
  {
    row: '3',
    name: 'POST execute header and body replayed with another workflowId',
    request: async () => {
      const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));

      return { ...signed, query: executeParams('w2') };
    },
    expect: mismatch,
  },
  {
    row: '3',
    name: 'POST execute header and body replayed with another stepId',
    request: async () => {
      const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));

      return {
        ...signed,
        query: executeParams('w1').map(([name, value]): [string, string] =>
          name === 'stepId' ? [name, 'other-step'] : [name, value]
        ),
      };
    },
    expect: mismatch,
  },
  {
    row: '4',
    name: 'POST execute replayed as action=preview',
    request: async () => {
      const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));

      return { ...signed, query: executeParams('w1', 'preview') };
    },
    expect: mismatch,
  },
  {
    row: '5',
    name: 'POST discover-shaped header sent as GET (method swap)',
    request: async () => {
      const { header } = await novuRequest('POST', discoverParams, {});

      return { method: 'GET', query: discoverParams, header };
    },
    expect: mismatch,
  },
  {
    row: '6',
    name: 'GET discover header (no body) sent as POST with body {}',
    request: async () => {
      const { header } = await novuRequest('GET', discoverParams);

      return { method: 'POST', query: discoverParams, body: '{}', header };
    },
    expect: mismatch,
  },
  {
    row: '7',
    name: 'POST execute body tampered',
    request: async () => {
      const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));

      return { ...signed, body: JSON.stringify({ ...executeEvent('w1', 'execute'), payload: { amount: 9999 } }) };
    },
    expect: mismatch,
  },
  {
    row: '8',
    name: 'same JSON, different bytes (spacing)',
    request: async () => {
      const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));

      return { ...signed, body: JSON.stringify(executeEvent('w1', 'execute'), null, 2) };
    },
    // Without the raw bytes the bridge re-serializes the parsed body, which equals what Novu signed.
    expect: {
      'express-raw-body': mismatch,
      'express-parsed-body': ok,
      'next-app-router': mismatch,
      hono: mismatch,
      lambda: mismatch,
      'lambda-base64': mismatch,
    },
  },
  {
    row: '14',
    name: 'older Novu: v1-only header',
    request: async () => {
      const body = JSON.stringify(executeEvent('w1', 'execute'));

      return { method: 'POST', query: executeParams('w1'), body, header: legacyV1Header(body) };
    },
    expect: ok,
  },
  {
    row: '14',
    name: 'older Novu: v1-only header, requireSignatureV2',
    mode: 'requireSignatureV2',
    request: async () => {
      const body = JSON.stringify(executeEvent('w1', 'execute'));

      return { method: 'POST', query: executeParams('w1'), body, header: legacyV1Header(body) };
    },
    expect: v2Required,
  },
  {
    row: '15',
    name: 'v2 stripped, replayed as preview (documented limit while v1 is accepted)',
    request: async () => {
      const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));

      return { ...signed, query: executeParams('w1', 'preview'), header: stripV2(signed.header) };
    },
    expect: ok,
  },
  {
    row: '15',
    name: 'v2 stripped, replayed as preview, requireSignatureV2',
    mode: 'requireSignatureV2',
    request: async () => {
      const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));

      return { ...signed, query: executeParams('w1', 'preview'), header: stripV2(signed.header) };
    },
    expect: v2Required,
  },
  {
    row: '15',
    name: 'v2 stripped, replayed as preview, NOVU_REQUIRE_SIGNATURE_V2=true',
    mode: 'NOVU_REQUIRE_SIGNATURE_V2=true',
    request: async () => {
      const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));

      return { ...signed, query: executeParams('w1', 'preview'), header: stripV2(signed.header) };
    },
    expect: v2Required,
  },
  {
    row: '16',
    name: 'reserved jobId added to a preview, not listed in q',
    request: async () => {
      const signed = await novuRequest('POST', previewParams('w1'), executeEvent('w1', 'preview'));

      return { ...signed, query: [...previewParams('w1'), ['jobId', 'job-of-another-subscriber']] };
    },
    expect: mismatch,
  },
  {
    row: 'legit',
    name: 'POST execute, requireSignatureV2',
    mode: 'requireSignatureV2',
    request: () => novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute')),
    expect: ok,
  },
];

const adapters: AdapterName[] = [
  'express-raw-body',
  'express-parsed-body',
  'next-app-router',
  'hono',
  'lambda',
  'lambda-base64',
];

function expectationFor(row: Row, adapter: AdapterName): Expectation {
  const expected = row.expect as Partial<Record<AdapterName, Expectation>>;

  return expected[adapter] ?? (row.expect as Expectation);
}

describe('novu-signature replay against real bridges', () => {
  beforeAll(async () => {
    novuApiUrl = await listen(
      createServer(async (request, response) => {
        const text = await readText(request);
        novuApiCalls.push({ path: request.url ?? '', body: text ? JSON.parse(text) : {} });
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ data: { acknowledged: true } }));
      })
    );
  });

  afterAll(async () => {
    await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
    mkdirSync(dirname(ARTIFACT), { recursive: true });
    writeFileSync(ARTIFACT, `${JSON.stringify(transcript, null, 2)}\n`);
  });

  for (const adapter of adapters) {
    describe(adapter, () => {
      for (const row of rows) {
        const expected = expectationFor(row, adapter);

        it(`row ${row.row}: ${row.name} → ${expected.status}${expected.code ? ` ${expected.code}` : ''}`, async () => {
          const request = await row.request();
          const send = await bridge(adapter, row.mode ?? 'default');
          const exchange = await send(request);
          transcript.push({
            adapter,
            row: row.row,
            name: row.name,
            mode: row.mode ?? 'default',
            request: { method: request.method, query: request.query, body: request.body },
            header: request.header,
            expected,
            status: exchange.status,
            code: exchange.code,
          });

          expect({ status: exchange.status, code: exchange.code }).toEqual({
            status: expected.status,
            code: expected.code,
          });
          row.check?.(exchange);
        });
      }
    });
  }

  it('a body already read by middleware is a 401 signature error, not a 500', async () => {
    const signed = await novuRequest('POST', executeParams('w1'), executeEvent('w1', 'execute'));
    const request = fetchRequest(signed);
    await request.text();

    const response = await serveRemix(serveOptions('default'))({ request });

    expect({ status: response.status, code: ((await response.json()) as { code?: string }).code }).toEqual(mismatch);
  });
});
