import { expect } from 'chai';
import { AGENT_TURN_ORIGIN_FIELD, isSignedForNovuOwnBridge, readAgentTurnOrigin } from './agent-turn-origin';

describe('agent turn origin', () => {
  const savedKeys = { internal: process.env.NOVU_INTERNAL_SECRET_KEY, alias: process.env.NOVU_SECRET_API_KEY };

  function restore(key: string, value: string | undefined): void {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  afterEach(() => {
    restore('NOVU_INTERNAL_SECRET_KEY', savedKeys.internal);
    restore('NOVU_SECRET_API_KEY', savedKeys.alias);
  });

  it('reads the IP address and browser a turn names', () => {
    expect(
      readAgentTurnOrigin({ [AGENT_TURN_ORIGIN_FIELD]: { ip: '2001:db8::7', userAgent: 'Mozilla/5.0' } })
    ).to.deep.equal({ ip: '2001:db8::7', userAgent: 'Mozilla/5.0' });
  });

  it('reads nothing from a turn that names no origin, or one that is not an IP address or a browser', () => {
    for (const body of [undefined, null, {}, { [AGENT_TURN_ORIGIN_FIELD]: null }, { [AGENT_TURN_ORIGIN_FIELD]: 'x' }]) {
      expect(readAgentTurnOrigin(body), JSON.stringify(body)).to.deep.equal({});
    }

    expect(
      readAgentTurnOrigin({ [AGENT_TURN_ORIGIN_FIELD]: { ip: '10.0.0.1, 198.51.100.7', userAgent: { name: 'x' } } })
    ).to.deep.equal({});
  });

  it('keeps no more of a browser than the audit log does', () => {
    const long = 'Mozilla/5.0 '.repeat(40);

    expect(readAgentTurnOrigin({ [AGENT_TURN_ORIGIN_FIELD]: { userAgent: long } })).to.deep.equal({
      userAgent: long.slice(0, 256),
    });
  });

  it("tells a turn signed with one of Novu's own keys from any other", () => {
    process.env.NOVU_INTERNAL_SECRET_KEY = 'novu-internal-key';
    process.env.NOVU_SECRET_API_KEY = 'novu-alias-key';

    expect(isSignedForNovuOwnBridge(['customer-key', 'novu-internal-key'])).to.equal(true);
    expect(isSignedForNovuOwnBridge(['novu-alias-key'])).to.equal(true);
    expect(isSignedForNovuOwnBridge(['customer-key'])).to.equal(false);

    delete process.env.NOVU_INTERNAL_SECRET_KEY;
    process.env.NOVU_SECRET_API_KEY = '  ';
    expect(isSignedForNovuOwnBridge(['', '  '])).to.equal(false);
  });
});
