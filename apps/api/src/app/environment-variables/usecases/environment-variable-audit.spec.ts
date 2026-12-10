import { encryptSecret } from '@novu/application-generic';
import { EnvironmentVariableType } from '@novu/shared';
import { expect } from 'chai';
import { environmentVariableEnvironments, environmentVariableUpdate } from './environment-variable-audit';

describe('environment variable audit', () => {
  const savedEncryptionKey = process.env.STORE_ENCRYPTION_KEY;
  const names = new Map([
    ['env-dev', 'Development'],
    ['env-prod', 'Production'],
  ]);

  before(() => {
    process.env.STORE_ENCRYPTION_KEY = savedEncryptionKey || 'XgVGHwIk^42&8v&xFowz1mp6^P3r*9l0';
  });

  after(() => {
    if (savedEncryptionKey === undefined) {
      delete process.env.STORE_ENCRYPTION_KEY;
    } else {
      process.env.STORE_ENCRYPTION_KEY = savedEncryptionKey;
    }
  });

  /** A variable as stored: each environment's value encrypted. */
  function variable(values: Record<string, string>, isSecret = false) {
    return {
      key: 'PAYMENTS_KEY',
      type: EnvironmentVariableType.STRING,
      isSecret,
      values: Object.entries(values).map(([environmentId, value]) => ({
        _environmentId: environmentId,
        value: encryptSecret(value),
      })),
    };
  }

  it('keeps an added value as one value by environment id, and names that environment apart', () => {
    const update = environmentVariableUpdate(
      variable({ 'env-dev': 'pk_dev' }),
      variable({ 'env-dev': 'pk_dev', 'env-prod': 'pk_prod' }),
      names
    );

    expect(update.before.values).to.deep.equal({ 'env-dev': 'pk_dev' });
    expect(update.after.values).to.deep.equal({ 'env-dev': 'pk_dev', 'env-prod': 'pk_prod' });
    expect(update.details).to.deep.equal({ environments: { 'env-prod': 'Production' } });
    expect(update.environmentIds).to.deep.equal(['env-prod']);
    expect(update.secretFields).to.deep.equal([]);
  });

  it('names only the environment whose value changed', () => {
    const update = environmentVariableUpdate(
      variable({ 'env-dev': 'pk_dev', 'env-prod': 'pk_prod' }),
      variable({ 'env-dev': 'pk_dev_2', 'env-prod': 'pk_prod' }),
      names
    );

    expect(update.after.values).to.deep.equal({ 'env-dev': 'pk_dev_2', 'env-prod': 'pk_prod' });
    expect(update.details).to.deep.equal({ environments: { 'env-dev': 'Development' } });
    expect(update.environmentIds).to.deep.equal(['env-dev']);
  });

  it('names the environment whose value was removed', () => {
    const update = environmentVariableUpdate(
      variable({ 'env-dev': 'pk_dev', 'env-prod': 'pk_prod' }),
      variable({ 'env-dev': 'pk_dev' }),
      names
    );

    expect(update.after.values).to.deep.equal({ 'env-dev': 'pk_dev' });
    expect(update.details).to.deep.equal({ environments: { 'env-prod': 'Production' } });
    expect(update.environmentIds).to.deep.equal(['env-prod']);
  });

  it("marks each environment's value of a secret variable as secret, so only that it changed shows", () => {
    const update = environmentVariableUpdate(
      variable({ 'env-dev': 'sk_dev' }, true),
      variable({ 'env-dev': 'sk_dev_2', 'env-prod': 'sk_prod' }, true),
      names
    );

    expect(update.secretFields).to.have.members(['values.env-dev', 'values.env-prod']);
    expect(update.details).to.deep.equal({ environments: { 'env-dev': 'Development', 'env-prod': 'Production' } });
    expect(update.environmentIds).to.have.members(['env-dev', 'env-prod']);
  });

  it('names and tags no environment when no value changed, as when a variable is renamed', () => {
    const update = environmentVariableUpdate(
      variable({ 'env-dev': 'pk_dev' }),
      variable({ 'env-dev': 'pk_dev' }),
      names
    );

    expect(update).to.not.have.property('details');
    expect(update).to.not.have.property('environmentIds');
  });

  it('tags no environment when only the secret switch changed', () => {
    const update = environmentVariableUpdate(
      variable({ 'env-dev': 'pk_dev', 'env-prod': 'pk_prod' }),
      variable({ 'env-dev': 'pk_dev', 'env-prod': 'pk_prod' }, true),
      names
    );

    expect(update).to.not.have.property('details');
    expect(update).to.not.have.property('environmentIds');
  });

  it('tags a created or deleted variable with the environments it holds values for', () => {
    expect(environmentVariableEnvironments(variable({ 'env-dev': 'a', 'env-prod': 'b' }), names)).to.deep.equal({
      environmentIds: ['env-dev', 'env-prod'],
      details: { environments: { 'env-dev': 'Development', 'env-prod': 'Production' } },
    });
  });

  it('tags a created or deleted variable without values with no environment', () => {
    expect(environmentVariableEnvironments(variable({}), names)).to.deep.equal({});
  });
});
