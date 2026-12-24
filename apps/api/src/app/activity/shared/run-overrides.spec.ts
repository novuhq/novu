import { expect } from 'chai';
import { stub } from 'sinon';
import { getRunOverrides } from './run-overrides';

describe('getRunOverrides', () => {
  const run = { transactionId: 'txn-1', environmentId: 'environment-id' };

  function jobRepository(find = stub().resolves([])) {
    return { find } as never;
  }

  it("returns the notification's overrides without reading the jobs", async () => {
    const find = stub().resolves([{ overrides: { sms: { to: '+1' } } }]);

    const overrides = await getRunOverrides(jobRepository(find), {
      ...run,
      notificationOverrides: { email: { from: 'a@b.c' } },
    });

    expect(overrides).to.deep.equal({ email: { from: 'a@b.c' } });
    expect(find.called).to.equal(false);
  });

  it("falls back to the first job's overrides when the notification has none", async () => {
    const find = stub().resolves([{ overrides: {} }, { overrides: { sms: { to: '+1' } } }, { overrides: { a: 1 } }]);

    const overrides = await getRunOverrides(jobRepository(find), { ...run, notificationOverrides: {} });

    expect(overrides).to.deep.equal({ sms: { to: '+1' } });
    expect(find.firstCall.args[0]).to.deep.equal({ transactionId: 'txn-1', _environmentId: 'environment-id' });
  });

  it('returns no overrides when neither the notification nor a job has them', async () => {
    expect(await getRunOverrides(jobRepository(stub().resolves([{}])), run)).to.deep.equal({});
  });

  it('lets a failed job read reject, so Resend never triggers without the overrides', async () => {
    const failure = new Error('down');

    try {
      await getRunOverrides(jobRepository(stub().rejects(failure)), run);
      expect.fail('Expected the job read failure to reject');
    } catch (error) {
      expect(error).to.equal(failure);
    }
  });
});
