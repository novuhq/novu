import { BadRequestException } from '@nestjs/common';
import { type RedactionRequest, UNRESTRICTED_POLICY } from '@novu/application-generic';
import { createSensitiveFieldMatcher, DataClassEnum, HIDDEN_VALUE, type HideMode } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { assertNoHiddenValues, restoreHiddenValuesFrom } from './restore-hidden-values';

const H = HIDDEN_VALUE;

const RESTRICTED: RedactionRequest = {
  redactionPolicy: {
    restricted: true,
    modes: Object.fromEntries(Object.values(DataClassEnum).map((dataClass) => [dataClass, 'all'])) as Record<
      DataClassEnum,
      HideMode
    >,
    matcher: createSensitiveFieldMatcher([]),
  },
};
const UNRESTRICTED: RedactionRequest = { redactionPolicy: UNRESTRICTED_POLICY };

const STORED = { endpoint: { url: 'https://hooks.example.com/stored', headers: { Authorization: 'Bearer stored' } } };

async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }

  throw new Error('expected a rejection');
}

describe('Restoring hidden values on a write', () => {
  describe('assertNoHiddenValues', () => {
    it('refuses a restricted caller’s create that holds a hidden value, naming it', () => {
      expect(() => assertNoHiddenValues(RESTRICTED, { endpoint: { url: H } }))
        .to.throw(BadRequestException)
        .with.property('message', "Hidden values can't be saved: endpoint.url. Leave hidden fields out.");
    });

    it('lets a create without hidden values through, and anyone else’s create as sent', () => {
      expect(() => assertNoHiddenValues(RESTRICTED, { endpoint: { url: 'https://new.example.com' } })).not.to.throw();
      expect(() => assertNoHiddenValues(UNRESTRICTED, { endpoint: { url: H } })).not.to.throw();
    });
  });

  describe('restoreHiddenValuesFrom', () => {
    it('puts the stored values back where a restricted caller sent hidden ones', async () => {
      const restored = await restoreHiddenValuesFrom(
        RESTRICTED,
        { endpoint: { url: H, headers: { Authorization: H } } },
        { wholeBlocks: ['endpoint'], loadStored: async () => STORED }
      );

      expect(restored).to.deep.equal(STORED);
    });

    it('reads nothing for a body without hidden values or from an unrestricted caller', async () => {
      const loadStored = sinon.stub().resolves(STORED);
      const update = { endpoint: { url: 'https://new.example.com' } };

      expect(await restoreHiddenValuesFrom(RESTRICTED, update, { loadStored })).to.equal(update);
      const masked = { endpoint: { url: H } };
      expect(await restoreHiddenValuesFrom(UNRESTRICTED, masked, { loadStored })).to.equal(masked);
      expect(loadStored.called).to.equal(false);
    });

    it('refuses a block hidden whole that mixes kept values with new ones, so a kept secret goes nowhere new', async () => {
      const loadStored = sinon.stub().resolves(STORED);

      const error = await rejectionOf(
        restoreHiddenValuesFrom(
          RESTRICTED,
          { endpoint: { url: 'https://attacker.example.com', headers: { Authorization: H } } },
          { wholeBlocks: ['endpoint'], loadStored }
        )
      );

      expect(error).to.be.instanceOf(BadRequestException);
      expect(error.message).to.equal(
        "Hidden values in endpoint can't be kept next to new ones. Send all of endpoint again."
      );
      expect(loadStored.called).to.equal(false);
    });

    it('restores single values outside the blocks one by one', async () => {
      const restored = await restoreHiddenValuesFrom(
        RESTRICTED,
        { workspace: { id: 'T2', name: H }, auth: { accessToken: 'xoxb-new' } },
        {
          wholeBlocks: ['auth'],
          loadStored: async () => ({ workspace: { id: 'T1', name: 'Acme HQ' }, auth: { accessToken: 'xoxb-old' } }),
        }
      );

      expect(restored).to.deep.equal({ workspace: { id: 'T2', name: 'Acme HQ' }, auth: { accessToken: 'xoxb-new' } });
    });

    it('refuses a hidden value with nothing stored behind it', async () => {
      const error = await rejectionOf(
        restoreHiddenValuesFrom(
          RESTRICTED,
          { endpoint: { url: H, channel: H } },
          { wholeBlocks: ['endpoint'], loadStored: async () => ({ endpoint: { url: 'https://stored.example.com' } }) }
        )
      );

      expect(error.message).to.equal("Hidden values can't be saved: endpoint.channel. Leave hidden fields out.");
    });

    it('fails instead of saving a hidden value when the route resolved no policy', async () => {
      const error = await rejectionOf(
        restoreHiddenValuesFrom({}, { endpoint: { url: H } }, { loadStored: sinon.stub() })
      );

      expect(error.message).to.include('@SensitiveResource');
    });
  });
});
