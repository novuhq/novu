import { EnvironmentRepository } from '@novu/dal';
import { ApiServiceLevelEnum, EnvironmentEnum } from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import { CreateEnvironmentCommand } from '../create-environment/create-environment.command';
import { CreateEnvironment } from '../create-environment/create-environment.usecase';

describe('Require signed subscriber tokens - PUT /v1/environments/:environmentId/subscriber-tokens #novu-v2', () => {
  let session: UserSession;
  let previousFlag: string | undefined;
  const environmentRepository = new EnvironmentRepository();

  function setFlag(enabled: boolean) {
    process.env.IS_SUBSCRIBER_TOKENS_ENABLED = enabled ? 'true' : 'false';
  }

  function setRequired(required: boolean, environmentId = session.environment._id, owner = session) {
    return owner.testAgent.put(`/v1/environments/${environmentId}/subscriber-tokens`).send({ required });
  }

  function findStored(owner = session) {
    return environmentRepository.findOne(
      { _id: owner.environment._id, _organizationId: owner.organization._id },
      'subscriberTokens'
    );
  }

  // The repository maps documents through JSON, so stored dates read back as ISO strings.
  function expectTimestamp(value: unknown) {
    expect(Number.isNaN(new Date(value as string).getTime()), `expected a timestamp, got ${value}`).to.equal(false);
  }

  function getRequirement() {
    return session.testAgent
      .get('/v1/internal/subscriber-tokens-requirement')
      .set('Authorization', `Bearer ${session.subscriberToken}`)
      .expect(200);
  }

  before(() => {
    previousFlag = process.env.IS_SUBSCRIBER_TOKENS_ENABLED;
  });

  beforeEach(async () => {
    setFlag(true);
    session = new UserSession();
    await session.initialize();
  });

  after(() => {
    if (previousFlag === undefined) {
      delete process.env.IS_SUBSCRIBER_TOKENS_ENABLED;
    } else {
      process.env.IS_SUBSCRIBER_TOKENS_ENABLED = previousFlag;
    }
  });

  it('should store requiredAt when turned on and keep the first requiredAt on a second turn-on', async () => {
    const first = await setRequired(true).expect(200);
    const stored = await findStored();

    expect(first.body.data.required).to.equal(true);
    const firstRequiredAt = new Date(first.body.data.requiredAt).getTime();
    expect(new Date(stored?.subscriberTokens?.requiredAt ?? 0).getTime()).to.equal(firstRequiredAt);

    const second = await setRequired(true).expect(200);
    const storedAfterSecond = await findStored();

    expect(second.body.data.requiredAt).to.equal(first.body.data.requiredAt);
    expect(new Date(storedAfterSecond?.subscriberTokens?.requiredAt ?? 0).getTime()).to.equal(firstRequiredAt);
  });

  it('should return the setting on the current environment', async () => {
    const { body: updated } = await setRequired(true).expect(200);
    const { body } = await session.testAgent.get('/v1/environments/me').expect(200);

    expect(body.data.subscriberTokens.requiredAt).to.equal(updated.data.requiredAt);
  });

  it('should remove the setting from the document when turned off', async () => {
    await setRequired(true).expect(200);

    const { body } = await setRequired(false).expect(200);
    const stored = await findStored();
    const { body: current } = await session.testAgent.get('/v1/environments/me').expect(200);

    expect(body.data).to.deep.equal({ required: false });
    expect(stored).to.exist;
    expect(stored).to.not.have.property('subscriberTokens');
    expect(current.data).to.not.have.property('subscriberTokens');
  });

  it('should refuse with subscriber_tokens_disabled and store nothing when the flag is off', async () => {
    setFlag(false);

    const { body } = await setRequired(true).expect(403);
    const stored = await findStored();

    expect(body.error).to.equal('subscriber_tokens_disabled');
    expect(stored).to.not.have.property('subscriberTokens');
  });

  it('should still turn the setting off when the flag is off', async () => {
    await setRequired(true).expect(200);
    setFlag(false);

    const { body } = await setRequired(false).expect(200);
    const stored = await findStored();

    expect(body.data).to.deep.equal({ required: false });
    expect(stored).to.not.have.property('subscriberTokens');
  });

  it("should not change another organization's environment", async () => {
    const otherSession = new UserSession();
    await otherSession.initialize();

    const { status } = await setRequired(true, otherSession.environment._id);
    const stored = await findStored(otherSession);

    expect(status).to.equal(404);
    expect(stored).to.not.have.property('subscriberTokens');
  });

  describe('Production environments created with tokens required', () => {
    // POST /v1/environments is a paid feature.
    beforeEach(async () => {
      await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);
    });

    async function createOrganization(): Promise<{ development: string; production: string }> {
      const owner = new UserSession();
      await owner.initialize({ noEnvironment: true });
      const createEnvironment = testServer.getService(CreateEnvironment);
      const base = { userId: owner.user._id, organizationId: owner.organization._id, system: true };
      const development = await createEnvironment.execute(
        CreateEnvironmentCommand.create({ ...base, name: EnvironmentEnum.DEVELOPMENT })
      );
      const production = await createEnvironment.execute(
        CreateEnvironmentCommand.create({
          ...base,
          name: EnvironmentEnum.PRODUCTION,
          parentEnvironmentId: development._id,
        })
      );

      return { development: development._id, production: production._id };
    }

    function settingOf(environmentId: string) {
      return environmentRepository.findOne({ _id: environmentId }, 'subscriberTokens');
    }

    async function createProduction(name = 'Staging'): Promise<string> {
      return (await postProduction(name)).body.data._id;
    }

    function postProduction(name = 'Staging') {
      return session.testAgent.post('/v1/environments').send({ name, color: '#2a9d8f' }).expect(201);
    }

    it("should require and lock a new organization's Production environment, and leave Development off", async () => {
      const { development, production } = await createOrganization();
      const stored = await settingOf(production);

      expectTimestamp(stored?.subscriberTokens?.requiredAt);
      expectTimestamp(stored?.subscriberTokens?.lockedAt);
      expect(await settingOf(development)).to.not.have.property('subscriberTokens');
    });

    it('should require and lock a Production environment added to an existing organization', async () => {
      const { body: createdBody } = await postProduction();
      const created = createdBody.data;

      expectTimestamp(created.subscriberTokens?.requiredAt);
      expectTimestamp(created.subscriberTokens?.lockedAt);

      const { body } = await session.testAgent.get('/v1/environments').expect(200);
      const listed = body.data.find((env: { _id: string }) => env._id === created._id);

      expect(listed.subscriberTokens).to.deep.equal(created.subscriberTokens);
    });

    it('should store nothing on a new environment when the flag is off', async () => {
      setFlag(false);
      const { development, production } = await createOrganization();

      expect(await settingOf(production)).to.not.have.property('subscriberTokens');
      expect(await settingOf(development)).to.not.have.property('subscriberTokens');
    });

    it('should refuse to turn a locked environment off and keep it required', async () => {
      const id = await createProduction();

      const { body } = await setRequired(false, id).expect(403);
      const stored = await settingOf(id);

      expect(body.error).to.equal('subscriber_tokens_locked');
      expectTimestamp(stored?.subscriberTokens?.requiredAt);
      expectTimestamp(stored?.subscriberTokens?.lockedAt);
    });

    it('should keep the lock when a locked environment is turned on again', async () => {
      const id = await createProduction();
      const before = await settingOf(id);

      const { body } = await setRequired(true, id).expect(200);
      const after = await settingOf(id);

      expect(body.data.required).to.equal(true);
      expect(new Date(body.data.lockedAt).getTime()).to.equal(
        new Date(before?.subscriberTokens?.lockedAt ?? 0).getTime()
      );
      expect(after?.subscriberTokens).to.deep.equal(before?.subscriberTokens);
    });

    it('should let Novu support signed in as a member turn a locked environment off, lock included', async () => {
      const id = await createProduction();
      await session.updateEETokenClaims({ act: { sub: 'user_novu_staff' } });

      const { body } = await setRequired(false, id).expect(200);

      expect(body.data).to.deep.equal({ required: false });
      expect(await settingOf(id)).to.not.have.property('subscriberTokens');
    });

    it('should still turn off a Production environment that was turned on by hand', async () => {
      await session.switchToProdEnvironment();
      await setRequired(true).expect(200);

      await setRequired(false).expect(200);

      expect(await findStored()).to.not.have.property('subscriberTokens');
    });

    it('should keep the lock when the environment is renamed', async () => {
      const id = await createProduction();

      await session.testAgent.put(`/v1/environments/${id}`).send({ name: 'QA', color: '#e76f51' }).expect(200);

      expectTimestamp((await settingOf(id))?.subscriberTokens?.lockedAt);
    });
  });

  describe('GET /v1/internal/subscriber-tokens-requirement', () => {
    it('should follow the stored setting', async () => {
      expect((await getRequirement()).body.data).to.deep.equal({ required: false });

      await setRequired(true).expect(200);
      expect((await getRequirement()).body.data).to.deep.equal({ required: true });

      await setRequired(false).expect(200);
      expect((await getRequirement()).body.data).to.deep.equal({ required: false });
    });

    it('should not require tokens when the flag is off, even with the setting stored', async () => {
      await environmentRepository.update(
        { _id: session.environment._id, _organizationId: session.organization._id },
        { $set: { 'subscriberTokens.requiredAt': new Date() } }
      );
      setFlag(false);

      expect((await getRequirement()).body.data).to.deep.equal({ required: false });
    });

    // The socket worker caches the answer for 60 s; an answer cached here too would let a change take two minutes
    it('should answer a change written by another API instance at once', async () => {
      expect((await getRequirement()).body.data).to.deep.equal({ required: false });

      await environmentRepository.update(
        { _id: session.environment._id, _organizationId: session.organization._id },
        { $set: { 'subscriberTokens.requiredAt': new Date() } }
      );

      expect((await getRequirement()).body.data).to.deep.equal({ required: true });
    });

    it('should reject a request without a subscriber token', async () => {
      await session.testAgent.get('/v1/internal/subscriber-tokens-requirement').expect(401);
    });
  });
});
