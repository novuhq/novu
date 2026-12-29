import { BadRequestException } from '@nestjs/common';
import {
  createSensitiveFieldMatcher,
  DataClassEnum,
  HIDDEN_VALUE,
  type HideMode,
  MASKED_SECRET_FILL,
  maskSecret,
} from '@novu/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  assertHiddenValuesRestored,
  assertNoHiddenValues,
  containsHiddenValue,
  findHiddenValuePaths,
  restoreHiddenValues,
  restoreHiddenValuesFrom,
} from './hidden-values';
import type { RedactionRequest } from './redaction.interceptor';
import { UNRESTRICTED_POLICY } from './redaction-policy';

const H = HIDDEN_VALUE;

const RESTRICTED: RedactionRequest = {
  redactionPolicy: {
    restricted: true,
    modes: Object.fromEntries(Object.values(DataClassEnum).map((dataClass) => [dataClass, 'all'])) as Record<
      DataClassEnum,
      HideMode
    >,
    matcher: createSensitiveFieldMatcher([]),
    ownSubscriberIds: [],
  },
};
const UNRESTRICTED: RedactionRequest = { redactionPolicy: UNRESTRICTED_POLICY };

describe('containsHiddenValue', () => {
  it('finds a hidden value at any depth', () => {
    expect(containsHiddenValue({ firstName: 'Jane', data: { tags: ['a', H] } })).toBe(true);
    expect(containsHiddenValue(H)).toBe(true);
  });

  it('finds a hidden value inside a longer string, such as a partly masked URL', () => {
    expect(containsHiddenValue({ webhookUrl: `https://hooks.acme.com/?token=${H}` })).toBe(true);
  });

  it('ignores everything else', () => {
    expect(containsHiddenValue({ firstName: 'Jane', note: 'code ••', data: null, count: 3 })).toBe(false);
    expect(containsHiddenValue(undefined)).toBe(false);
  });

  it('ignores a credential’s mask, whose longer run of dots holds the same six', () => {
    const endpoint = { routingKey: maskSecret('R0NV9604PAGERDUTYROUTINGKEY12345'), url: MASKED_SECRET_FILL };

    expect(containsHiddenValue({ endpoint })).toBe(false);
    expect(containsHiddenValue({ endpoint, region: H })).toBe(true);
  });
});

describe('restoreHiddenValues', () => {
  const stored = { email: 'jane@acme.com', phone: '+1555', data: { plan: 'pro', seats: 3, tags: ['vip', 'eu'] } };

  it('puts back the stored value wherever a hidden value was sent', () => {
    const incoming = { email: H, firstName: 'Janet', data: { plan: H, seats: H, tags: [H, 'us'] } };

    expect(restoreHiddenValues(incoming, stored)).toEqual({
      value: { email: 'jane@acme.com', firstName: 'Janet', data: { plan: 'pro', seats: 3, tags: ['vip', 'us'] } },
      unresolvedPaths: [],
    });
  });

  it('copies the value it was given, keeping its prototype', () => {
    class UpdateSubscriberDto {
      email?: string;
    }
    const incoming = Object.assign(new UpdateSubscriberDto(), { email: H });

    const { value } = restoreHiddenValues(incoming, stored);

    expect(value).toBeInstanceOf(UpdateSubscriberDto);
    expect(value.email).toBe('jane@acme.com');
    expect(incoming.email).toBe(H);
  });

  it('reports a hidden value with nothing stored at its path', () => {
    const incoming = { email: H, lastName: H, data: { region: H } };

    const { unresolvedPaths } = restoreHiddenValues(incoming, { ...stored, lastName: null });

    expect(unresolvedPaths).toEqual(['lastName', 'data.region']);
  });

  it('reports every hidden value when nothing is stored, as on a create', () => {
    expect(restoreHiddenValues({ email: H, phone: '+1' }, undefined).unresolvedPaths).toEqual(['email']);
  });

  it('reports a string holding a hidden value among other text, which it cannot restore', () => {
    const incoming = { data: { config: `{"otp":"${H}","region":"us"}` } };

    expect(restoreHiddenValues(incoming, { data: { config: '{"otp":"1","region":"eu"}' } }).unresolvedPaths).toEqual([
      'data.config',
    ]);
  });
});

describe('findHiddenValuePaths', () => {
  it('names each place that holds a hidden value, inside a longer string too', () => {
    const body = { payload: { name: 'Ada', items: [{ note: `Ref ${H}` }] }, overrides: { sms: { from: H } } };

    expect(findHiddenValuePaths(body)).toEqual(['payload.items.0.note', 'overrides.sms.from']);
  });

  it('finds none in a value without hidden values', () => {
    expect(findHiddenValuePaths({ payload: { name: 'Ada' }, overrides: undefined })).toEqual([]);
  });
});

describe('assertHiddenValuesRestored', () => {
  it('returns the restored value when every hidden value was restored', () => {
    expect(assertHiddenValuesRestored({ value: { email: 'jane@acme.com' }, unresolvedPaths: [] })).toEqual({
      email: 'jane@acme.com',
    });
  });

  it('refuses with a 400 naming the hidden values it could not restore', () => {
    const restoration = { value: {}, unresolvedPaths: ['email', 'data.region'] };

    expect(() => assertHiddenValuesRestored(restoration)).toThrow(BadRequestException);
    expect(() => assertHiddenValuesRestored({ value: {}, unresolvedPaths: ['email'] })).toThrow(
      "Hidden values can't be saved: email. Leave hidden fields out."
    );
    expect(() => assertHiddenValuesRestored(restoration)).toThrow(
      "Hidden values can't be saved: email, data.region. Leave hidden fields out."
    );
  });
});

describe('assertNoHiddenValues', () => {
  it('refuses a restricted caller’s create that holds a hidden value, naming it', () => {
    expect(() => assertNoHiddenValues(RESTRICTED, { endpoint: { url: H } })).toThrow(
      new BadRequestException("Hidden values can't be saved: endpoint.url. Leave hidden fields out.")
    );
  });

  it('lets a create without hidden values through, and anyone else’s create as sent', () => {
    expect(() => assertNoHiddenValues(RESTRICTED, { endpoint: { url: 'https://new.example.com' } })).not.toThrow();
    expect(() => assertNoHiddenValues(UNRESTRICTED, { endpoint: { url: H } })).not.toThrow();
  });

  it('fails instead of saving a hidden value when the route resolved no policy', () => {
    expect(() => assertNoHiddenValues({}, { endpoint: { url: H } })).toThrow('@SensitiveResource');
  });
});

describe('restoreHiddenValuesFrom', () => {
  const STORED = { endpoint: { url: 'https://hooks.example.com/stored', headers: { Authorization: 'Bearer stored' } } };

  it('puts the stored values back where a restricted caller sent hidden ones', async () => {
    const restored = await restoreHiddenValuesFrom(
      RESTRICTED,
      { endpoint: { url: H, headers: { Authorization: H } } },
      { wholeBlocks: ['endpoint'], loadStored: async () => STORED }
    );

    expect(restored).toEqual(STORED);
  });

  it('reads nothing for a body without hidden values or from an unrestricted caller', async () => {
    const loadStored = vi.fn(async () => STORED);
    const update = { endpoint: { url: 'https://new.example.com' } };
    const masked = { endpoint: { url: H } };

    expect(await restoreHiddenValuesFrom(RESTRICTED, update, { loadStored })).toBe(update);
    expect(await restoreHiddenValuesFrom(UNRESTRICTED, masked, { loadStored })).toBe(masked);
    expect(loadStored).not.toHaveBeenCalled();
  });

  it('leaves a restricted caller’s unchanged credential masks to the route, which restores them itself', async () => {
    const loadStored = vi.fn(async () => STORED);
    const unchanged = { endpoint: { routingKey: maskSecret('R0NV9604PAGERDUTYROUTINGKEY12345'), region: 'us' } };

    expect(await restoreHiddenValuesFrom(RESTRICTED, unchanged, { wholeBlocks: ['endpoint'], loadStored })).toBe(
      unchanged
    );
    expect(loadStored).not.toHaveBeenCalled();
  });

  it('refuses a block hidden whole that mixes kept values with new ones, so a kept secret goes nowhere new', async () => {
    const loadStored = vi.fn(async () => STORED);

    await expect(
      restoreHiddenValuesFrom(
        RESTRICTED,
        { endpoint: { url: 'https://attacker.example.com', headers: { Authorization: H } } },
        { wholeBlocks: ['endpoint'], loadStored }
      )
    ).rejects.toThrow(
      new BadRequestException("Hidden values in endpoint can't be kept next to new ones. Send all of endpoint again.")
    );
    expect(loadStored).not.toHaveBeenCalled();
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

    expect(restored).toEqual({ workspace: { id: 'T2', name: 'Acme HQ' }, auth: { accessToken: 'xoxb-new' } });
  });

  it('refuses a hidden value with nothing stored behind it, or no stored record at all', async () => {
    await expect(
      restoreHiddenValuesFrom(
        RESTRICTED,
        { endpoint: { url: H, channel: H } },
        { wholeBlocks: ['endpoint'], loadStored: async () => ({ endpoint: { url: 'https://stored.example.com' } }) }
      )
    ).rejects.toThrow("Hidden values can't be saved: endpoint.channel. Leave hidden fields out.");
    await expect(restoreHiddenValuesFrom(RESTRICTED, { email: H }, { loadStored: async () => null })).rejects.toThrow(
      "Hidden values can't be saved: email. Leave hidden fields out."
    );
  });

  it('fails instead of saving a hidden value when the route resolved no policy', async () => {
    await expect(restoreHiddenValuesFrom({}, { endpoint: { url: H } }, { loadStored: vi.fn() })).rejects.toThrow(
      '@SensitiveResource'
    );
  });
});
