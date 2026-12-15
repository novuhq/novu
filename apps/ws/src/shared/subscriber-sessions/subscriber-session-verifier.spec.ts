import { Logger } from '@nestjs/common';
import { SUBSCRIBER_SESSION_TYP } from '@novu/application-generic';
import { expect } from 'chai';
import jwt from 'jsonwebtoken';
import sinon from 'sinon';
import { fakeJwks } from '../../../e2e/fake-jwks';
import { SubscriberSessionVerifier } from './subscriber-session-verifier';

const JWT_SECRET = 'subscriber-session-verifier-spec-secret';
const claims = { _id: 'sub-id', subscriberId: 'sub', organizationId: 'org', environmentId: 'env' };

describe('SubscriberSessionVerifier without API_ROOT_URL', () => {
  let savedEnv: Record<string, string | undefined>;
  let warn: sinon.SinonStub;
  let error: sinon.SinonStub;
  let verifier: SubscriberSessionVerifier;

  beforeEach(() => {
    savedEnv = { API_ROOT_URL: process.env.API_ROOT_URL, JWT_SECRET: process.env.JWT_SECRET };
    delete process.env.API_ROOT_URL;
    process.env.JWT_SECRET = JWT_SECRET;
    warn = sinon.stub(Logger, 'warn');
    error = sinon.stub(Logger, 'error');
    verifier = new SubscriberSessionVerifier();
  });

  afterEach(() => {
    sinon.restore();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('warns at startup instead of logging an error', () => {
    expect(error.called).to.equal(false);
    expect(warn.calledOnce).to.equal(true);
  });

  it('refuses token sessions and still verifies hash sessions', async () => {
    const { kid, privateKey } = fakeJwks.signingKey;
    const tokenSession = jwt.sign({ ...claims, authMethod: 'token' }, privateKey, {
      algorithm: 'ES256',
      audience: 'widget_user',
      expiresIn: '1h',
      header: { alg: 'ES256', typ: SUBSCRIBER_SESSION_TYP, kid },
    });
    const hashSession = jwt.sign(claims, JWT_SECRET, { algorithm: 'HS256', audience: 'widget_user', expiresIn: '1h' });

    expect(await verifier.verify(tokenSession)).to.equal(undefined);
    expect(await verifier.verify(hashSession)).to.include({ subscriberId: 'sub', aud: 'widget_user' });
  });
});
