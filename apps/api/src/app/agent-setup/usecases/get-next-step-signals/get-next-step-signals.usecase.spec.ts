import { expect } from 'chai';
import sinon from 'sinon';

import { GetNextStepSignalsCommand } from './get-next-step-signals.command';
import { GetNextStepSignals } from './get-next-step-signals.usecase';

describe('GetNextStepSignals', () => {
  const command = GetNextStepSignalsCommand.create({ organizationId: 'org-1', environmentId: 'env-1' });

  function makeUsecase(find: sinon.SinonStub) {
    const logger = { setContext: sinon.stub(), warn: sinon.stub() };
    const usecase = new GetNextStepSignals({ find } as never, logger as never);

    return { usecase, logger };
  }

  it('reports a trigger when the request log has one made with the secret key', async () => {
    const { usecase } = makeUsecase(sinon.stub().resolves({ data: [{ id: 'req_1' }], rows: 1 }));

    expect(await usecase.execute(command)).to.deep.equal({ triggeredWithSecretKey: true });
  });

  it('reports no trigger when the request log has none', async () => {
    const { usecase } = makeUsecase(sinon.stub().resolves({ data: [], rows: 0 }));

    expect(await usecase.execute(command)).to.deep.equal({ triggeredWithSecretKey: false });
  });

  it("reads only accepted secret key triggers of the caller's organization and environment", async () => {
    const find = sinon.stub().resolves({ data: [], rows: 0 });
    const { usecase } = makeUsecase(find);

    await usecase.execute(command);

    const { where, limit } = find.firstCall.args[0];
    const serialized = JSON.stringify(where);

    expect(limit).to.equal(1);
    expect(serialized).to.contain('org-1');
    expect(serialized).to.contain('env-1');
    expect(serialized).to.contain('ApiKey');
    expect(serialized).to.contain('/v1/events/trigger');
    expect(serialized).to.contain('/v1/events/trigger/bulk');
    expect(serialized).to.contain('/v1/events/trigger/broadcast');
  });

  it('reports no trigger, and does not fail, when the request log cannot be read', async () => {
    const { usecase, logger } = makeUsecase(sinon.stub().rejects(new Error('ClickHouse is down')));

    expect(await usecase.execute(command)).to.deep.equal({ triggeredWithSecretKey: false });
    expect(logger.warn.calledOnce).to.equal(true);
  });
});
