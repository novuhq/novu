import { describe, expect, it } from 'vitest';

import { encodeBase62 } from '../utils/base62';
import { normalizeEnvironmentIdForLookup } from './environment-access';

describe('normalizeEnvironmentIdForLookup', () => {
  it('decodes dashboard environment slugs', () => {
    const internalId = '6615943e7ace93b0540ae377';
    const slugId = `prod_env_${encodeBase62(internalId)}`;

    expect(normalizeEnvironmentIdForLookup(slugId)).to.equal(internalId);
  });

  it('returns ObjectIds unchanged', () => {
    const internalId = '6615943e7ace93b0540ae377';

    expect(normalizeEnvironmentIdForLookup(internalId)).to.equal(internalId);
  });
});