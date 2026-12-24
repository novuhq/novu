import { createHash } from 'node:crypto';
import { ApiAuthSchemeEnum, AuditActorTypeEnum, AuditSourceEnum, UserSessionData } from '@novu/shared';
import { expect } from 'chai';
import {
  AuditRequest,
  isAuditRecordingMuted,
  readAuditRequestFacts,
  readAuditRequestOrigin,
  runAsAuditActor,
  runWithAuditRequest,
  runWithAuditRequestOrigin,
  runWithoutAuditRecording,
} from './audit-request-context';

const session = {
  _id: 'user-1',
  organizationId: 'org-1',
  environmentId: 'env-1',
  roles: [],
  permissions: [],
  scheme: ApiAuthSchemeEnum.BEARER,
} as UserSessionData;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('audit request context', () => {
  it('reads nothing outside a request', () => {
    expect(readAuditRequestFacts()).to.deep.equal({});
  });

  it('reads the session, the IP and both user agents of the request', () => {
    const request: AuditRequest = {
      headers: { 'user-agent': 'Mozilla/5.0', 'novu-user-agent': 'novu-cli/2.4.0' },
      user: session,
      authScheme: ApiAuthSchemeEnum.BEARER,
    };

    const facts = runWithAuditRequest(
      request,
      () => '203.0.113.42',
      () => readAuditRequestFacts()
    );

    expect(facts).to.deep.equal({
      session,
      authScheme: ApiAuthSchemeEnum.BEARER,
      ip: '203.0.113.42',
      userAgent: 'Mozilla/5.0',
      novuUserAgent: 'novu-cli/2.4.0',
      secretKey: undefined,
    });
  });

  it('names a secret key by the hash it is stored under and its last four characters', () => {
    const key = `${'a'.repeat(28)}f2a9`;

    const facts = runWithAuditRequest(
      { headers: { authorization: `ApiKey ${key}` } },
      () => undefined,
      () => readAuditRequestFacts()
    );

    expect(facts.secretKey).to.deep.equal({ hash: sha256(key), last4: 'f2a9' });
  });

  it('keeps the last characters of a value too short to be a key out of the facts', () => {
    const facts = runWithAuditRequest(
      { headers: { authorization: 'ApiKey short' } },
      () => undefined,
      () => readAuditRequestFacts()
    );

    expect(facts.secretKey).to.deep.equal({ hash: sha256('short') });
  });

  it('reads the user that the guards add after the context started, across awaits', async () => {
    const request: AuditRequest = { headers: {} };

    await runWithAuditRequest(
      request,
      () => undefined,
      async () => {
        await new Promise((resolve) => setImmediate(resolve));
        request.user = session;

        expect(readAuditRequestFacts().session).to.equal(session);
      }
    );
  });

  it('reads no IP when finding it fails', () => {
    const facts = runWithAuditRequest(
      { headers: {} },
      () => {
        throw new Error('bad header');
      },
      () => readAuditRequestFacts()
    );

    expect(facts.ip).to.equal(undefined);
  });

  it('attributes changes to the given actor, whatever request they run in', () => {
    const actor = { type: AuditActorTypeEnum.MEMBER, id: 'user-2' };

    const facts = runWithAuditRequest(
      { headers: { 'user-agent': 'novu-bridge' } },
      () => '10.0.0.1',
      () => runAsAuditActor(actor, AuditSourceEnum.COPILOT, () => readAuditRequestFacts())
    );

    expect(facts).to.deep.equal({ actor, source: AuditSourceEnum.COPILOT });
  });

  it("keeps the request's IP and browser for an actor acting from the person's own browser, when asked", () => {
    const actor = { type: AuditActorTypeEnum.UNKNOWN };

    const facts = runWithAuditRequest(
      { headers: { 'user-agent': 'Mozilla/5.0' } },
      () => '198.51.100.7',
      () =>
        runAsAuditActor(actor, AuditSourceEnum.DASHBOARD, () => readAuditRequestFacts(), { keepRequestOrigin: true })
    );

    expect(facts).to.deep.equal({
      actor,
      source: AuditSourceEnum.DASHBOARD,
      ip: '198.51.100.7',
      userAgent: 'Mozilla/5.0',
    });
  });

  it('keeps, inside another actor, the IP and browser that actor kept, and only those', () => {
    const member = { type: AuditActorTypeEnum.MEMBER, id: 'user-1' };
    const fromBrowser = { headers: { 'user-agent': 'Mozilla/5.0' } };
    const nested = (keepOuterOrigin: boolean) =>
      runWithAuditRequest(
        fromBrowser,
        () => '198.51.100.7',
        () =>
          runAsAuditActor(
            member,
            AuditSourceEnum.COPILOT,
            () =>
              runAsAuditActor(member, AuditSourceEnum.COPILOT, () => readAuditRequestFacts(), {
                keepRequestOrigin: true,
              }),
            { keepRequestOrigin: keepOuterOrigin }
          )
      );

    expect(nested(true)).to.deep.equal({
      actor: member,
      source: AuditSourceEnum.COPILOT,
      ip: '198.51.100.7',
      userAgent: 'Mozilla/5.0',
    });
    expect(nested(false)).to.deep.equal({ actor: member, source: AuditSourceEnum.COPILOT });
  });

  describe("a call Novu makes to itself for a person, such as a turn of Novu's own agents", () => {
    const member = { type: AuditActorTypeEnum.MEMBER, id: 'user-1' };
    const fromTheBridgeCall = { headers: { 'user-agent': 'node' } };

    it("records the person's IP and browser, never those of the call itself", () => {
      const facts = runWithAuditRequest(
        fromTheBridgeCall,
        () => '10.0.18.86',
        () =>
          runWithAuditRequestOrigin({ ip: '198.51.100.7', userAgent: 'Mozilla/5.0' }, () =>
            runAsAuditActor(member, AuditSourceEnum.COPILOT, () => readAuditRequestFacts(), { keepRequestOrigin: true })
          )
      );

      expect(facts).to.deep.equal({
        actor: member,
        source: AuditSourceEnum.COPILOT,
        ip: '198.51.100.7',
        userAgent: 'Mozilla/5.0',
      });
    });

    it('records no IP or browser when the call names none', () => {
      const facts = runWithAuditRequest(
        fromTheBridgeCall,
        () => '10.0.18.86',
        () =>
          runWithAuditRequestOrigin({}, () =>
            runAsAuditActor(member, AuditSourceEnum.COPILOT, () => readAuditRequestFacts(), { keepRequestOrigin: true })
          )
      );

      expect(facts).to.deep.include({ actor: member, source: AuditSourceEnum.COPILOT });
      expect([facts.ip, facts.userAgent]).to.deep.equal([undefined, undefined]);
    });

    it('passes on the IP and browser a change made now would be recorded with', async () => {
      expect(readAuditRequestOrigin()).to.deep.equal({});

      const fromTheRequest = runWithAuditRequest(
        { headers: { 'user-agent': 'Mozilla/5.0' } },
        () => '198.51.100.7',
        () => readAuditRequestOrigin()
      );
      expect(fromTheRequest).to.deep.equal({ ip: '198.51.100.7', userAgent: 'Mozilla/5.0' });

      const keptByTheActor = await runWithAuditRequestOrigin({ ip: '2001:db8::7' }, () =>
        runAsAuditActor(
          member,
          AuditSourceEnum.COPILOT,
          async () => {
            await new Promise((resolve) => setImmediate(resolve));

            return readAuditRequestOrigin();
          },
          { keepRequestOrigin: true }
        )
      );
      expect(keptByTheActor).to.deep.equal({ ip: '2001:db8::7' });

      const leftOutByTheActor = runWithAuditRequestOrigin({ ip: '198.51.100.7' }, () =>
        runAsAuditActor(member, AuditSourceEnum.COPILOT, () => readAuditRequestOrigin())
      );
      expect(leftOutByTheActor).to.deep.equal({});
    });
  });

  it('mutes recording only inside runWithoutAuditRecording, across awaits, and keeps the request', async () => {
    const request: AuditRequest = { headers: { 'user-agent': 'Mozilla/5.0' }, user: session };

    expect(isAuditRecordingMuted()).to.equal(false);

    await runWithAuditRequest(
      request,
      () => undefined,
      () =>
        runWithoutAuditRecording(async () => {
          await new Promise((resolve) => setImmediate(resolve));

          expect(isAuditRecordingMuted()).to.equal(true);
          expect(readAuditRequestFacts().session).to.equal(session);
        })
    );

    expect(isAuditRecordingMuted()).to.equal(false);
  });
});
