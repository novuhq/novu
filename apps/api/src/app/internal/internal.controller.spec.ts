import type { SubscriberTokensRequirement } from '@novu/application-generic';
import { expect } from 'chai';
import sinon from 'sinon';
import { InternalController } from './internal.controller';
import type { StatelessSubscriberSession } from './subscriber-jwt-stateless.strategy';
import type { UpdateSubscriberOnlineState } from './usecases/update-subscriber-online-state/update-subscriber-online-state.usecase';

const newrelic = require('newrelic');

const SESSION = { _organizationId: 'org-id', _environmentId: 'env-id' } as StatelessSubscriberSession;

describe('InternalController getSubscriberTokensRequirement', () => {
  const ignore = sinon.stub();
  const isRequired = sinon.stub();
  const controller = new InternalController(
    {} as UpdateSubscriberOnlineState,
    { isRequired } as unknown as SubscriberTokensRequirement
  );

  beforeEach(() => {
    sinon.stub(newrelic, 'getTransaction').returns({ ignore });
  });

  afterEach(() => {
    sinon.restore();
    ignore.reset();
    isRequired.reset();
  });

  it('drops a successful call from New Relic', async () => {
    isRequired.resolves(true);

    expect(await controller.getSubscriberTokensRequirement(SESSION)).to.deep.equal({ required: true });
    expect(ignore.calledOnce).to.equal(true);
  });

  it('keeps a failed call in New Relic', async () => {
    isRequired.rejects(new Error('database down'));

    const error = await controller.getSubscriberTokensRequirement(SESSION).catch((err) => err);

    expect(error.message).to.equal('database down');
    expect(ignore.called).to.equal(false);
  });

  it('answers when New Relic throws', async () => {
    isRequired.resolves(false);
    ignore.throws(new Error('agent down'));

    expect(await controller.getSubscriberTokensRequirement(SESSION)).to.deep.equal({ required: false });
  });
});
