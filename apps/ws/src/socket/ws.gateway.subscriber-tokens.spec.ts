import { createPublicKey, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SUBSCRIBER_SESSION_TYP } from '@novu/application-generic';
import { EnvironmentEntity, EnvironmentRepository, SubscriberEntity, SubscriberRepository } from '@novu/dal';
import { WebSocketEventEnum } from '@novu/shared';
import { wsTestServer } from '@novu/testing';
import { expect } from 'chai';
import jwt from 'jsonwebtoken';
import sinon from 'sinon';
import { io, Socket } from 'socket.io-client';
import { fakeJwks } from '../../e2e/fake-jwks';
import { WSGateway } from './ws.gateway';

const LOG_PATH = process.env.WS_SUBSCRIBER_TOKENS_LOG ?? join(tmpdir(), 'ws-subscriber-tokens.log');
const FLAG = 'IS_SUBSCRIBER_TOKENS_ENABLED';

type ObservedEvent = { at: number; client: string; event: string; detail?: string };

const environmentRepository = new EnvironmentRepository();
const subscriberRepository = new SubscriberRepository();
const observed: ObservedEvent[] = [];

function objectId() {
  return randomBytes(12).toString('hex');
}

async function createEnvironment(requiredAt?: Date): Promise<EnvironmentEntity> {
  return environmentRepository.create({
    _organizationId: objectId(),
    name: 'ws-subscriber-tokens',
    identifier: `ws-subscriber-tokens-${objectId()}`,
    apiKeys: [{ key: `ws-subscriber-tokens-${objectId()}`, _userId: objectId() }],
    ...(requiredAt && { subscriberTokens: { requiredAt } }),
  });
}

async function createSubscriber(environment: EnvironmentEntity): Promise<SubscriberEntity> {
  return subscriberRepository.create({
    _environmentId: environment._id,
    _organizationId: environment._organizationId,
    subscriberId: `ws-subscriber-tokens-${objectId()}`,
  });
}

function sessionClaims(subscriber: SubscriberEntity) {
  return {
    _id: subscriber._id,
    subscriberId: subscriber.subscriberId,
    organizationId: subscriber._organizationId,
    environmentId: subscriber._environmentId,
    contextKeys: [],
    firstName: '',
    lastName: '',
    email: '',
  };
}

function signHashSession(subscriber: SubscriberEntity, claims: Record<string, unknown> = {}) {
  return jwt.sign({ ...sessionClaims(subscriber), ...claims }, process.env.JWT_SECRET as string, {
    algorithm: 'HS256',
    audience: 'widget_user',
    issuer: 'novu_api',
    expiresIn: '15d',
  });
}

function signTokenSession(subscriber: SubscriberEntity) {
  const { kid, privateKey } = fakeJwks.signingKey;

  return jwt.sign({ ...sessionClaims(subscriber), authMethod: 'token', scope: [] }, privateKey, {
    algorithm: 'ES256',
    audience: 'widget_user',
    issuer: 'novu_api',
    expiresIn: '1h',
    header: { alg: 'ES256', typ: SUBSCRIBER_SESSION_TYP, kid },
  });
}

function signSession(subscriber: SubscriberEntity, authMethod?: 'token') {
  return authMethod ? signTokenSession(subscriber) : signHashSession(subscriber);
}

type TrackedClient = {
  socket: Socket;
  connected: Promise<void>;
  disconnected: Promise<string>;
  received: (event: string) => boolean;
};

function connect(name: string, token: string, via: 'auth' | 'query' = 'auth'): TrackedClient {
  const socket = io(`http://localhost:${process.env.PORT}`, {
    ...(via === 'auth' ? { auth: { token } } : { query: { token } }),
    transports: ['websocket'],
    reconnection: false,
  });
  const events = new Set<string>();

  socket.onAny((event: string) => {
    observed.push({ at: Date.now(), client: name, event });
    events.add(event);
  });

  const connected = new Promise<void>((resolve) =>
    socket.once('connect', () => {
      observed.push({ at: Date.now(), client: name, event: 'connect' });
      resolve();
    })
  );
  const disconnected = new Promise<string>((resolve) =>
    socket.once('disconnect', (reason) => {
      observed.push({ at: Date.now(), client: name, event: 'disconnect', detail: reason });
      resolve(reason);
    })
  );

  return { socket, connected, disconnected, received: (event) => events.has(event) };
}

function within<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    sleep(ms).then(() => {
      throw new Error(`${label} did not happen within ${ms}ms`);
    }),
  ]);
}

async function waitForOnline(subscriber: SubscriberEntity) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const found = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });
    if (found?.isOnline === true) {
      return;
    }
    await sleep(50);
  }
  throw new Error(`subscriber ${subscriber._id} was not marked online`);
}

function setFlag(enabled: boolean) {
  if (enabled) {
    process.env[FLAG] = 'true';
  } else {
    delete process.env[FLAG];
  }
}

function sendAgentEvent(subscriber: SubscriberEntity, message: string) {
  return wsTestServer
    .getService(WSGateway)
    .sendMessage(subscriber._id, WebSocketEventEnum.AGENT_EVENT, { message }, []);
}

describe('WSGateway subscriber tokens requirement', () => {
  const originalFlag = process.env[FLAG];
  const clients: TrackedClient[] = [];

  function track(name: string, token: string, via?: 'auth' | 'query') {
    const client = connect(name, token, via);
    clients.push(client);

    return client;
  }

  afterEach(() => {
    for (const { socket } of clients.splice(0)) {
      socket.disconnect();
    }
    if (originalFlag === undefined) {
      delete process.env[FLAG];
    } else {
      process.env[FLAG] = originalFlag;
    }
  });

  after(() => {
    writeFileSync(
      LOG_PATH,
      observed
        .sort((a, b) => a.at - b.at)
        .map((e) => `${new Date(e.at).toISOString()} ${e.client} ${e.event}${e.detail ? ` ${e.detail}` : ''}`)
        .join('\n')
        .concat('\n')
    );
  });

  it('refuses a session without a subscriber token and accepts a token session while required', async () => {
    setFlag(true);
    const environment = await createEnvironment(new Date());
    const subscriber = await createSubscriber(environment);

    const hash = track('required-hash', signSession(subscriber));
    expect(await within(hash.disconnected, 2000, 'required-hash refusal')).to.equal('io server disconnect');

    const token = track('required-token', signSession(subscriber, 'token'));
    await within(token.connected, 2000, 'required-token connect');
    await waitForOnline(subscriber);
    expect(token.socket.connected).to.equal(true);
  });

  it('accepts a token session sent in auth and a hash session sent in the URL by an older SDK', async () => {
    setFlag(false);
    const environment = await createEnvironment();
    const tokenSubscriber = await createSubscriber(environment);
    const hashSubscriber = await createSubscriber(environment);

    const token = track('auth-es256-token', signSession(tokenSubscriber, 'token'), 'auth');
    const legacy = track('query-hash', signSession(hashSubscriber), 'query');
    await within(Promise.all([token.connected, legacy.connected]), 2000, 'auth and query connect');
    await Promise.all([waitForOnline(tokenSubscriber), waitForOnline(hashSubscriber)]);
  });

  it('refuses an HS256 session that claims to be a token session, and one signed with the published key as the secret', async () => {
    setFlag(true);
    const environment = await createEnvironment(new Date());
    const subscriber = await createSubscriber(environment);
    const publicPem = createPublicKey(fakeJwks.signingKey.privateKey).export({ type: 'spki', format: 'pem' });

    const forged = track('required-forged-token', signHashSession(subscriber, { authMethod: 'token', scope: [] }));
    expect(await within(forged.disconnected, 2000, 'required-forged-token refusal')).to.equal('io server disconnect');

    const confused = track(
      'required-public-key-as-secret',
      jwt.sign({ ...sessionClaims(subscriber), authMethod: 'token', aud: 'widget_user' }, publicPem, {
        algorithm: 'HS256',
        header: { alg: 'HS256', typ: SUBSCRIBER_SESSION_TYP, kid: fakeJwks.signingKey.kid },
      })
    );
    expect(await within(confused.disconnected, 2000, 'required-public-key-as-secret refusal')).to.equal(
      'io server disconnect'
    );
  });

  it('closes a session opened before the switch on the next delivery, while a token session still receives it', async () => {
    setFlag(false);
    const environment = await createEnvironment(new Date());
    const subscriber = await createSubscriber(environment);

    const hash = track('before-switch-hash', signSession(subscriber));
    const token = track('before-switch-token', signSession(subscriber, 'token'));
    await within(Promise.all([hash.connected, token.connected]), 2000, 'before-switch connect');
    await waitForOnline(subscriber);

    setFlag(true);
    const tokenReceived = new Promise((resolve) => token.socket.once(WebSocketEventEnum.AGENT_EVENT, resolve));
    await sendAgentEvent(subscriber, 'after the switch');

    expect(await within(hash.disconnected, 2000, 'before-switch-hash close')).to.equal('io server disconnect');
    expect(await within(tokenReceived, 2000, 'before-switch-token message')).to.deep.equal({
      message: 'after the switch',
    });
    expect(hash.received(WebSocketEventEnum.AGENT_EVENT)).to.equal(false);
    expect(token.socket.connected).to.equal(true);
  });

  it('refuses a session without a subscriber token when the requirement cannot be read, and accepts a token session', async () => {
    setFlag(true);
    const environment = await createEnvironment();
    const subscriber = await createSubscriber(environment);
    const unreadable = sinon
      .stub(EnvironmentRepository.prototype, 'findOne')
      .rejects(new Error('environment store unavailable'));

    try {
      const hash = track('unreadable-hash', signSession(subscriber));
      expect(await within(hash.disconnected, 2000, 'unreadable-hash refusal')).to.equal('io server disconnect');

      const token = track('unreadable-token', signSession(subscriber, 'token'));
      await within(token.connected, 2000, 'unreadable-token connect');
      expect(token.socket.connected).to.equal(true);
    } finally {
      unreadable.restore();
    }
  });

  it('keeps accepting and delivering to a session without a subscriber token while the flag is off', async () => {
    setFlag(false);
    const environment = await createEnvironment(new Date());
    const subscriber = await createSubscriber(environment);

    const hash = track('flag-off-hash', signSession(subscriber));
    await within(hash.connected, 2000, 'flag-off-hash connect');
    await waitForOnline(subscriber);

    const received = new Promise((resolve) => hash.socket.once(WebSocketEventEnum.AGENT_EVENT, resolve));
    await sendAgentEvent(subscriber, 'flag off');

    expect(await within(received, 2000, 'flag-off-hash message')).to.deep.equal({ message: 'flag off' });
    expect(hash.socket.connected).to.equal(true);
  });
});
