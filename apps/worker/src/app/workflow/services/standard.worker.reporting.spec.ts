import { Logger } from '@nestjs/common';
import { BridgeRequestError } from '@novu/application-generic';
import { expect } from 'chai';
import sinon from 'sinon';
import { StandardWorker } from './standard.worker';

const nr = require('newrelic');

const data = { _environmentId: 'env', _id: 'job', _organizationId: 'org', _userId: 'user' };
const bridgeError = {
  url: 'https://bridge.example.com',
  code: 'ExecutionEventPayloadInvalidError',
  message: 'Invalid payload',
  statusCode: 400,
};

describe('Standard Worker failure reporting', () => {
  let noticeError: sinon.SinonStub;
  let logError: sinon.SinonStub;
  let logWarn: sinon.SinonStub;

  beforeEach(() => {
    noticeError = sinon.stub(nr, 'noticeError');
    logError = sinon.stub(Logger, 'error');
    logWarn = sinon.stub(Logger, 'warn');
  });

  afterEach(() => {
    sinon.restore();
  });

  async function failWith(error: Error) {
    const setJobAsFailed = { execute: sinon.stub().resolves() };
    // Skips the constructor, which would connect to the queues.
    const worker = Object.assign(Object.create(StandardWorker.prototype), {
      DEFAULT_ATTEMPTS: 3,
      featureFlagsService: { getFlag: sinon.stub().resolves(false) },
      jobRepository: { findOne: sinon.stub().resolves(null) },
      runJob: { execute: sinon.stub().rejects(error), shouldBackoff: () => false },
      setJobAsFailed,
    });

    const thrown = await worker
      .getWorkerProcessor()({ data })
      .catch((caught: Error) => caught);
    await worker.jobHasFailed({ data, attemptsMade: 1 }, thrown);

    expect(thrown).to.equal(error);
    expect(setJobAsFailed.execute.calledOnce).to.equal(true);
  }

  it('warns about a customer-caused bridge failure without reporting it to New Relic', async () => {
    await failWith(new BridgeRequestError(bridgeError, true));

    expect(logWarn.calledOnce).to.equal(true);
    expect(logError.called).to.equal(false);
    expect(noticeError.called).to.equal(false);
  });

  for (const [name, error] of [
    ['a Novu-caused bridge failure', new BridgeRequestError(bridgeError)],
    ['any other failure', new Error('boom')],
  ] as const) {
    it(`logs and reports ${name} as an error`, async () => {
      await failWith(error);

      expect(logError.calledOnce).to.equal(true);
      expect(logWarn.called).to.equal(false);
      expect(noticeError.calledOnceWithExactly(error)).to.equal(true);
    });
  }
});
