import { ApiAuthSchemeEnum } from '@novu/shared';
import { expect } from 'chai';
import { canReadRawTraces } from './auth.utils';

describe('canReadRawTraces', () => {
  it('keeps raw traces from API keys, keyless and OAuth', () => {
    expect(canReadRawTraces(ApiAuthSchemeEnum.API_KEY)).to.equal(false);
    expect(canReadRawTraces(ApiAuthSchemeEnum.KEYLESS)).to.equal(false);
    expect(canReadRawTraces(ApiAuthSchemeEnum.OAUTH2)).to.equal(false);
  });

  it('gives raw traces to dashboard sessions and the internal token', () => {
    expect(canReadRawTraces(ApiAuthSchemeEnum.BEARER)).to.equal(true);
    expect(canReadRawTraces(ApiAuthSchemeEnum.INTERNAL)).to.equal(true);
  });
});
