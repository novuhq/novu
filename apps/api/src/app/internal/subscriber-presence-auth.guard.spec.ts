import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { expect } from 'chai';
import jwt from 'jsonwebtoken';
import { SubscriberJwtStatelessStrategy } from './subscriber-jwt-stateless.strategy';
import { SubscriberPresenceAuthGuard } from './subscriber-presence-auth.guard';

const ENV_KEYS = ['INTERNAL_SERVICES_API_KEY', 'JWT_SECRET'] as const;

function expiredSession(): string {
  return jwt.sign(
    {
      subscriberId: 'subscriber-1',
      environmentId: 'environment-1',
      organizationId: 'organization-1',
      aud: 'widget_user',
      exp: Math.floor(Date.now() / 1000) - 60,
    },
    `${process.env.JWT_SECRET}`
  );
}

async function presenceReport(internalKey: string) {
  const request = {
    headers: { authorization: `Bearer ${expiredSession()}`, 'x-novu-internal-key': internalKey },
    user: undefined as unknown,
  };
  const response = { setHeader: () => {}, end: () => {} };
  const context = {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ExecutionContext;

  try {
    return { accepted: await new SubscriberPresenceAuthGuard().canActivate(context), user: request.user };
  } catch (error) {
    return { error };
  }
}

describe('SubscriberPresenceAuthGuard: INTERNAL_SERVICES_API_KEY holds a list', () => {
  const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

  before(() => {
    process.env.JWT_SECRET = 'presence-guard-test-secret';
    process.env.INTERNAL_SERVICES_API_KEY = 'old,new';
    // Registers the passport strategy the guard falls back to
    new SubscriberJwtStatelessStrategy();
  });

  after(() => {
    for (const key of ENV_KEYS) {
      if (originalEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalEnv[key];
      }
    }
  });

  for (const key of ['new', 'old']) {
    it(`accepts an expired session from a socket server sending "${key}"`, async () => {
      expect(await presenceReport(key)).to.deep.equal({
        accepted: true,
        user: { subscriberId: 'subscriber-1', _environmentId: 'environment-1', _organizationId: 'organization-1' },
      });
    });
  }

  for (const key of ['old,new', 'other']) {
    it(`refuses an expired session sent with "${key}"`, async () => {
      const result = await presenceReport(key);

      expect(result.error).to.be.instanceOf(UnauthorizedException);
    });
  }
});
