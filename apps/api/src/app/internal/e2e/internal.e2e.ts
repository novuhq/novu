import { SubscriberRepository } from '@novu/dal';
import { SubscriberSessionAuthMethodEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import jwt from 'jsonwebtoken';
import { NovuTokens } from '../../shared/services/novu-tokens.service';

const subscriberRepository = new SubscriberRepository();

describe('Internal Controller (GET /v1/internal) - #novu-v2', () => {
  let session: UserSession;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
  });

  describe('/subscriber-online-state (POST)', () => {
    it('should return 401 when invalid JWT token is provided', async () => {
      const { body } = await session.testAgent
        .post('/v1/internal/subscriber-online-state')
        .set('Authorization', 'Bearer invalid-jwt-token')
        .send({
          isOnline: true,
        })
        .expect(401);

      expect(body.message).to.contain('Unauthorized');
    });

    it('should return 401 when no JWT token is provided', async () => {
      const { body } = await session.testAgent
        .post('/v1/internal/subscriber-online-state')
        .send({
          isOnline: true,
        })
        .expect(401);

      expect(body.message).to.contain('Unauthorized');
    });

    it('should return 401 when JWT token has wrong audience', async () => {
      // Use the regular user token instead of subscriber token (wrong audience)
      const { body } = await session.testAgent
        .post('/v1/internal/subscriber-online-state')
        .set('Authorization', `Bearer ${session.token}`)
        .send({
          isOnline: true,
        })
        .expect(401);

      expect(body.message).to.contain('Unauthorized');
    });

    it('should return 200 when valid subscriber JWT token is provided', async () => {
      const { body } = await session.testAgent
        .post('/v1/internal/subscriber-online-state')
        .set('Authorization', `Bearer ${session.subscriberToken}`)
        .send({
          isOnline: true,
        })
        .expect(200);

      expect(body.data.success).to.equal(true);
      expect(body.data.message).to.equal('Subscriber online state updated successfully');
    });

    it('should update subscriber to offline status', async () => {
      const { body } = await session.testAgent
        .post('/v1/internal/subscriber-online-state')
        .set('Authorization', `Bearer ${session.subscriberToken}`)
        .send({
          isOnline: false,
        })
        .expect(200);

      expect(body.data.success).to.equal(true);
      expect(body.data.message).to.equal('Subscriber online state updated successfully');
    });

    it('should persist the online state for the subscriber in the token', async () => {
      const subscriberQuery = { subscriberId: session.subscriberId, _environmentId: session.environment._id };

      await session.testAgent
        .post('/v1/internal/subscriber-online-state')
        .set('Authorization', `Bearer ${session.subscriberToken}`)
        .send({ isOnline: true })
        .expect(200);

      const online = await subscriberRepository.findOne(subscriberQuery);
      expect(online?.isOnline).to.equal(true);
      expect(online?.lastOnlineAt).to.be.a('string');

      await session.testAgent
        .post('/v1/internal/subscriber-online-state')
        .set('Authorization', `Bearer ${session.subscriberToken}`)
        .send({ isOnline: false })
        .expect(200);

      const offline = await subscriberRepository.findOne(subscriberQuery);
      expect(offline?.isOnline).to.equal(false);
    });

    describe('with a session that already expired', () => {
      const INTERNAL_KEY = 'internal-services-key-e2e';
      let previousKey: string | undefined;
      let expiredSession: string;

      beforeEach(() => {
        previousKey = process.env.INTERNAL_SERVICES_API_KEY;
        process.env.INTERNAL_SERVICES_API_KEY = INTERNAL_KEY;
        const claims = jwt.decode(session.subscriberToken) as Record<string, unknown>;
        const { iat: _iat, exp: _exp, ...rest } = claims;
        expiredSession = jwt.sign({ ...rest, exp: Math.floor(Date.now() / 1000) - 60 }, `${process.env.JWT_SECRET}`);
      });

      afterEach(() => {
        process.env.INTERNAL_SERVICES_API_KEY = previousKey;
      });

      it('should record offline when the socket server sends the internal services key', async () => {
        const subscriberQuery = { subscriberId: session.subscriberId, _environmentId: session.environment._id };
        await subscriberRepository.update(subscriberQuery, { $set: { isOnline: true } });

        await session.testAgent
          .post('/v1/internal/subscriber-online-state')
          .set('Authorization', `Bearer ${expiredSession}`)
          .set('X-Novu-Internal-Key', INTERNAL_KEY)
          .send({ isOnline: false })
          .expect(200);

        expect((await subscriberRepository.findOne(subscriberQuery))?.isOnline).to.equal(false);
      });

      it('should record offline for an expired token session when the socket server sends the internal services key', async () => {
        const subscriberQuery = { subscriberId: session.subscriberId, _environmentId: session.environment._id };
        await subscriberRepository.update(subscriberQuery, { $set: { isOnline: true } });
        const subscriber = await subscriberRepository.findOne(subscriberQuery);
        const tokenSession = new NovuTokens().sign(
          'subscriberSession',
          {
            _id: `${subscriber?._id}`,
            organizationId: session.organization._id,
            environmentId: session.environment._id,
            subscriberId: session.subscriberId,
            contextKeys: [],
            authMethod: SubscriberSessionAuthMethodEnum.TOKEN,
            scope: [],
            aud: 'widget_user',
            iss: 'novu_api',
          },
          1
        ).token;
        await new Promise((resolve) => setTimeout(resolve, 2100));

        await session.testAgent
          .post('/v1/internal/subscriber-online-state')
          .set('Authorization', `Bearer ${tokenSession}`)
          .send({ isOnline: false })
          .expect(401);
        await session.testAgent
          .post('/v1/internal/subscriber-online-state')
          .set('Authorization', `Bearer ${tokenSession}`)
          .set('X-Novu-Internal-Key', INTERNAL_KEY)
          .send({ isOnline: false })
          .expect(200);

        expect((await subscriberRepository.findOne(subscriberQuery))?.isOnline).to.equal(false);
      });

      it('should return 401 without the internal services key', async () => {
        await session.testAgent
          .post('/v1/internal/subscriber-online-state')
          .set('Authorization', `Bearer ${expiredSession}`)
          .send({ isOnline: false })
          .expect(401);
      });

      it('should return 401 with a wrong internal services key', async () => {
        await session.testAgent
          .post('/v1/internal/subscriber-online-state')
          .set('Authorization', `Bearer ${expiredSession}`)
          .set('X-Novu-Internal-Key', 'not-the-key')
          .send({ isOnline: false })
          .expect(401);
      });

      it('should return 401 for a token not signed by the API, even with the internal services key', async () => {
        const forged = jwt.sign(jwt.decode(expiredSession) as object, 'another-secret');

        await session.testAgent
          .post('/v1/internal/subscriber-online-state')
          .set('Authorization', `Bearer ${forged}`)
          .set('X-Novu-Internal-Key', INTERNAL_KEY)
          .send({ isOnline: false })
          .expect(401);
      });
    });

    it('should succeed without writing anything when the subscriber was deleted', async () => {
      const subscriberQuery = { subscriberId: session.subscriberId, _environmentId: session.environment._id };
      await subscriberRepository.delete(subscriberQuery);

      await session.testAgent
        .post('/v1/internal/subscriber-online-state')
        .set('Authorization', `Bearer ${session.subscriberToken}`)
        .send({ isOnline: true })
        .expect(200);

      const subscriber = await subscriberRepository.findOne(subscriberQuery);
      expect(subscriber).to.equal(null);
    });
  });
});
