import { expect } from 'chai';
import { getSwaggerServerUrls } from './swagger-servers';

const CLOUD = ['https://api.novu.co', 'https://eu.api.novu.co'];

describe('getSwaggerServerUrls', () => {
  it('returns Novu Cloud servers when not self-hosted', () => {
    expect(getSwaggerServerUrls({ API_ROOT_URL: 'https://novu.example.com' })).to.deep.equal(CLOUD);
  });

  it('returns Novu Cloud servers when self-hosted but API_ROOT_URL is not set', () => {
    expect(getSwaggerServerUrls({ IS_SELF_HOSTED: 'true' })).to.deep.equal(CLOUD);
    expect(getSwaggerServerUrls({ IS_SELF_HOSTED: 'true', API_ROOT_URL: '  ' })).to.deep.equal(CLOUD);
  });

  it('lists API_ROOT_URL first on self-hosted instances and keeps Novu Cloud servers', () => {
    expect(getSwaggerServerUrls({ IS_SELF_HOSTED: 'true', API_ROOT_URL: 'https://novu.example.com' })).to.deep.equal([
      'https://novu.example.com',
      ...CLOUD,
    ]);
  });

  it('strips trailing slashes from API_ROOT_URL', () => {
    expect(getSwaggerServerUrls({ IS_SELF_HOSTED: 'true', API_ROOT_URL: 'https://novu.example.com//' })[0]).to.equal(
      'https://novu.example.com'
    );
  });

  it('does not duplicate a Novu Cloud server when API_ROOT_URL points to it', () => {
    expect(getSwaggerServerUrls({ IS_SELF_HOSTED: 'true', API_ROOT_URL: 'https://eu.api.novu.co' })).to.deep.equal([
      'https://eu.api.novu.co',
      'https://api.novu.co',
    ]);
  });

  it('keeps Novu Cloud defaults during SDK spec generation', () => {
    expect(
      getSwaggerServerUrls({
        IS_SELF_HOSTED: 'true',
        LOCAL_SWAGGER_GENERATION: 'true',
        API_ROOT_URL: 'http://127.0.0.1:3000',
      })
    ).to.deep.equal(CLOUD);
  });
});
