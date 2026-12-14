import { expect } from 'chai';
import { stub } from 'sinon';
import { getRunOverrides } from './run-overrides';

describe('getRunOverrides', () => {
  const run = { transactionId: 'txn-1', environmentId: 'environment-id' };

  function buildDeps(find = stub().resolves([])) {
    return {
      jobRepository: { find } as never,
      logger: { warn: stub() } as never,
    };
  }

  it("returns the notification's overrides without reading the jobs", async () => {
    const find = stub().resolves([{ overrides: { sms: { to: '+1' } } }]);

    const overrides = await getRunOverrides(buildDeps(find), {
      ...run,
      notificationOverrides: { email: { from: 'a@b.c' } },
    });

    expect(overrides).to.deep.equal({ email: { from: 'a@b.c' } });
    expect(find.called).to.equal(false);
  });

  it("falls back to the first job's overrides when the notification has none", async () => {
    const find = stub().resolves([{ overrides: {} }, { overrides: { sms: { to: '+1' } } }, { overrides: { a: 1 } }]);

    const overrides = await getRunOverrides(buildDeps(find), { ...run, notificationOverrides: {} });

    expect(overrides).to.deep.equal({ sms: { to: '+1' } });
    expect(find.firstCall.args[0]).to.deep.equal({ transactionId: 'txn-1', _environmentId: 'environment-id' });
  });

  it('returns no overrides when neither the notification nor a job has them, or the job read fails', async () => {
    expect(await getRunOverrides(buildDeps(stub().resolves([{}])), run)).to.deep.equal({});
    expect(await getRunOverrides(buildDeps(stub().rejects(new Error('down'))), run)).to.deep.equal({});
  });
});
