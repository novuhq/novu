import { ClientMessages, NtfrTunnel, ServerMessages } from '@novu/ntfr-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * @novu/ntfr-client pins zod 3.22.3, and pnpm-workspace.yaml overrides that to zod 4
 * (GHSA-mrhx-c7xc-m3w5). The tunnel validates every server message with zod before it forwards
 * the request to the local app, so these cases guard the `novu dev` tunnel on the zod version
 * the lockfile resolves.
 */

class FakeWebSocket extends EventTarget {
  static instances: FakeWebSocket[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  binaryType = 'blob';
  sent: string[] = [];

  constructor(public readonly url: string) {
    super();
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = this.OPEN;
      this.dispatchEvent(new Event('open'));
    });
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = this.CLOSED;
  }

  receive(message: unknown) {
    this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(message) }));
  }

  get sentMessages(): Array<Record<string, unknown>> {
    return this.sent.map((data) => JSON.parse(data));
  }
}

const REQUEST = {
  type: 'request',
  id: 'req-1',
  headers: { host: 'tunnel.example', 'content-type': 'application/json' },
  method: 'POST',
  url: 'https://tunnel.example/api/novu?action=health',
  body: '{"hello":"world"}',
};

describe('ntfr tunnel client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let tunnel: NtfrTunnel;
  let socket: FakeWebSocket;

  async function waitForResponseEnd(id: string) {
    await vi.waitFor(() => {
      expect(socket.sentMessages).toContainEqual(expect.objectContaining({ type: 'response-end', id }));
    });
  }

  beforeEach(async () => {
    FakeWebSocket.instances = [];
    fetchMock = vi.fn(
      async () =>
        new Response('{"status":"ok"}', {
          status: 200,
          headers: { 'content-type': 'application/json', 'content-length': '15' },
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    tunnel = new NtfrTunnel('tunnel.example', 'localhost:4000', false, { WebSocket: FakeWebSocket });
    await tunnel.connect();
    [socket] = FakeWebSocket.instances;
  });

  afterEach(() => {
    tunnel.socket?.close();
    vi.unstubAllGlobals();
  });

  it('connects to the tunnel host', () => {
    expect(socket.url).toBe('wss://tunnel.example/connect');
  });

  it('forwards a request message to the local app and streams the response back', async () => {
    socket.receive(REQUEST);
    await waitForResponseEnd('req-1');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:4000/api/novu?action=health', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: REQUEST.body,
    });

    const [start, chunk, end] = socket.sentMessages;
    expect(start).toEqual({
      type: 'response-start',
      id: 'req-1',
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    expect(chunk).toMatchObject({ type: 'response-chunk', id: 'req-1' });
    expect(atob(chunk.data as string)).toBe('{"status":"ok"}');
    expect(end).toEqual({ type: 'response-end', id: 'req-1' });

    for (const message of socket.sentMessages) {
      expect(ClientMessages.safeParse(message).success).toBe(true);
    }
  });

  it('sends no body for a GET request', async () => {
    socket.receive({ ...REQUEST, id: 'req-get', method: 'GET', body: '' });
    await waitForResponseEnd('req-get');

    expect(fetchMock).toHaveBeenCalledWith('http://localhost:4000/api/novu?action=health', {
      method: 'GET',
      headers: { 'content-type': 'application/json' },
      body: undefined,
    });
  });

  it('ignores messages that are not valid requests', async () => {
    const { body: _body, ...withoutBody } = REQUEST;
    socket.receive(withoutBody);
    socket.receive({ ...REQUEST, headers: { 'x-count': 1 } });
    socket.receive({ ...REQUEST, type: 'response' });
    socket.receive('not an object');

    socket.receive({ ...REQUEST, id: 'req-valid' });
    await waitForResponseEnd('req-valid');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(socket.sentMessages.every((message) => message.id === 'req-valid')).toBe(true);
  });

  it('answers with a 502 when the local app is unreachable', async () => {
    fetchMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    socket.receive(REQUEST);
    await waitForResponseEnd('req-1');

    expect(socket.sentMessages[0]).toMatchObject({ type: 'response-start', id: 'req-1', status: 502 });
  });

  describe('server message schema', () => {
    it('accepts a request with or without the https flag', () => {
      expect(ServerMessages.safeParse(REQUEST).success).toBe(true);
      expect(ServerMessages.safeParse({ ...REQUEST, https: true }).success).toBe(true);
      expect(ServerMessages.safeParse({ ...REQUEST, headers: {} }).success).toBe(true);
    });

    it('rejects malformed requests', () => {
      expect(ServerMessages.safeParse({ ...REQUEST, headers: { 'x-count': 1 } }).success).toBe(false);
      expect(ServerMessages.safeParse({ ...REQUEST, method: undefined }).success).toBe(false);
      expect(ServerMessages.safeParse({ ...REQUEST, type: 'response' }).success).toBe(false);
      expect(ServerMessages.safeParse(null).success).toBe(false);
    });
  });
});
