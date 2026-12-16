import { createSensitiveFieldMatcher } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { PayloadValidationException } from '../../exceptions/payload-validation-exception';
import { ParseEventRequestMulticastCommand } from './parse-event-request.command';
import { ParseEventRequest } from './parse-event-request.usecase';

describe('ParseEventRequest request traces', () => {
  function createUsecase(words: string[] | undefined) {
    const traceLogRepository = { createRequest: sinon.stub().resolves() };
    const requestLogSensitiveFields = {
      forEnvironment: sinon.stub().resolves(words && createSensitiveFieldMatcher(words)),
    };
    const logger = { setContext: sinon.stub(), warn: sinon.stub(), error: sinon.stub(), info: sinon.stub() };
    const usecase = new ParseEventRequest(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      traceLogRepository as never,
      {} as never,
      {} as never,
      requestLogSensitiveFields as never
    );

    return { usecase, traceLogRepository, requestLogSensitiveFields };
  }

  const command = {
    organizationId: 'org',
    environmentId: 'env',
    userId: 'user',
    identifier: 'welcome',
    requestId: 'req_1',
    to: 'sub-1',
    payload: { otp: 123456, name: 'Ada' },
    workflow: {
      _id: 'workflow',
      validatePayload: true,
      payloadSchema: { type: 'object', properties: { otp: { type: 'string' } } },
    },
  } as unknown as ParseEventRequestMulticastCommand;

  async function storedRawData(traceLogRepository: { createRequest: sinon.SinonStub }, eventType: string) {
    const trace = traceLogRepository.createRequest
      .getCalls()
      .map((call) => call.args[0][0])
      .find((traceData) => traceData.event_type === eventType);

    return JSON.parse(trace.raw_data);
  }

  it("stores a failed payload validation's raw data with the organization's sensitive fields filtered", async () => {
    const { usecase, traceLogRepository, requestLogSensitiveFields } = createUsecase(['otp']);

    const error = await usecase.execute(command).catch((caught: unknown) => caught);

    expect(error).to.be.instanceOf(PayloadValidationException);
    expect((await storedRawData(traceLogRepository, 'request_payload_validation_failed')).payload).to.deep.equal({
      otp: '[filtered]',
      name: 'Ada',
    });
    expect(requestLogSensitiveFields.forEnvironment.firstCall.args[0]).to.deep.equal({
      organizationId: 'org',
      environmentId: 'env',
    });
  });

  it("stores no trace when the words can't be read, and still fails with the validation error", async () => {
    const { usecase, traceLogRepository, requestLogSensitiveFields } = createUsecase(['otp']);
    requestLogSensitiveFields.forEnvironment.rejects(new Error('organization read failed'));

    const error = await usecase.execute(command).catch((caught: unknown) => caught);

    expect(error).to.be.instanceOf(PayloadValidationException);
    expect(traceLogRepository.createRequest.called).to.equal(false);
  });

  it('stores the raw data as it was without sensitive fields', async () => {
    const { usecase, traceLogRepository } = createUsecase(undefined);

    await usecase.execute(command).catch(() => undefined);

    expect((await storedRawData(traceLogRepository, 'request_payload_validation_failed')).payload).to.deep.equal({
      otp: 123456,
      name: 'Ada',
    });
  });
});
