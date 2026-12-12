import { randomUUID } from 'node:crypto';
import { CommunityUserRepository } from '@novu/dal';
import { expect } from 'chai';
import sinon from 'sinon';

/** A new account's first requests each make its Novu user with an upsert on `externalId`, often at the same moment. */
describe('One Novu user per sign-in account #novu-v2', () => {
  const userRepository = new CommunityUserRepository();
  const FIRST_REQUESTS = 10;

  const newExternalId = () => `user_${randomUUID().replace(/-/g, '')}`;
  /** What MongoDB answers when a unique index refuses an insert. */
  const duplicateKeyError = () => Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });

  afterEach(() => {
    sinon.restore();
  });

  it('makes one user when the first requests upsert it at once', async () => {
    const externalId = newExternalId();
    const email = `${externalId}@example.com`;

    const results = await Promise.all(
      Array.from({ length: FIRST_REQUESTS }, () => userRepository.upsert({ externalId }, { externalId, email }))
    );

    expect(await userRepository.count({ externalId })).to.equal(1);
    expect(new Set(results.map((result) => String(result.value?._id))).size).to.equal(1);
    expect(results.filter((result) => !result.lastErrorObject?.updatedExisting)).to.have.length(1);
  });

  it('answers the upserts MongoDB does not retry by itself with the one user', async () => {
    const externalId = newExternalId();
    const email = `${externalId}@example.com`;
    // Not a plain equality on `externalId`, so MongoDB returns the duplicate key error instead of retrying.
    const query = { $and: [{ externalId }, { externalId: { $exists: true } }] };

    const results = await Promise.all(
      Array.from({ length: FIRST_REQUESTS }, () => userRepository.upsert(query, { externalId, email }))
    );

    expect(await userRepository.count({ externalId })).to.equal(1);
    expect(new Set(results.map((result) => String(result.value?._id))).size).to.equal(1);
  });

  it('retries a duplicate key error once, and answers with the user another request just made', async () => {
    const externalId = newExternalId();
    const email = `${externalId}@example.com`;
    const madeMeanwhile = await userRepository.create({ externalId, email });
    // The other request's insert lands between this upsert's lookup and its own insert.
    const findOneAndUpdate = sinon.stub(userRepository._model, 'findOneAndUpdate').callThrough();
    findOneAndUpdate.onFirstCall().rejects(duplicateKeyError());

    const result = await userRepository.upsert({ externalId }, { externalId, email });

    expect(findOneAndUpdate.callCount).to.equal(2);
    expect(String(result.value?._id)).to.equal(String(madeMeanwhile._id));
    expect(result.lastErrorObject?.updatedExisting).to.equal(true);
  });

  it('retries only once', async () => {
    const externalId = newExternalId();
    const error = duplicateKeyError();
    const findOneAndUpdate = sinon.stub(userRepository._model, 'findOneAndUpdate').rejects(error);

    const failure = await userRepository
      .upsert({ externalId }, { externalId, email: `${externalId}@example.com` })
      .then(
        () => undefined,
        (thrown: Error) => thrown
      );

    expect(failure).to.equal(error);
    expect(findOneAndUpdate.callCount).to.equal(2);
  });

  it('refuses a second user for an account, and keeps users without one', async () => {
    const externalId = newExternalId();
    await userRepository.create({ externalId, email: `${externalId}@example.com` });

    const error = await userRepository.create({ externalId, email: `${newExternalId()}@example.com` }).then(
      () => undefined,
      (failure: { code?: number }) => failure
    );
    expect(error?.code).to.equal(11000);

    await userRepository.create({ email: `${newExternalId()}@example.com` });
    await userRepository.create({ email: `${newExternalId()}@example.com` });
  });
});
