import { expect } from 'chai';

import { buildAgentApiRootUrl } from './agent-api-root-url';

describe('buildAgentApiRootUrl', () => {
  const originalApiRootUrl = process.env.API_ROOT_URL;
  const originalApiWebhookUrl = process.env.API_WEBHOOK_URL;
  const originalAgentApiHostname = process.env.AGENT_API_HOSTNAME;

  beforeEach(() => {
    delete process.env.AGENT_API_HOSTNAME;
  });

  afterEach(() => {
    if (originalApiRootUrl === undefined) delete process.env.API_ROOT_URL;
    else process.env.API_ROOT_URL = originalApiRootUrl;
    if (originalApiWebhookUrl === undefined) delete process.env.API_WEBHOOK_URL;
    else process.env.API_WEBHOOK_URL = originalApiWebhookUrl;
    if (originalAgentApiHostname === undefined) delete process.env.AGENT_API_HOSTNAME;
    else process.env.AGENT_API_HOSTNAME = originalAgentApiHostname;
  });

  it('uses API_ROOT_URL when API_WEBHOOK_URL is not set', () => {
    process.env.API_ROOT_URL = 'https://api.example.com';
    delete process.env.API_WEBHOOK_URL;

    expect(buildAgentApiRootUrl()).to.equal('https://api.example.com');
  });

  it('prefers API_WEBHOOK_URL over API_ROOT_URL when both are set', () => {
    process.env.API_ROOT_URL = 'https://api.example.com';
    process.env.API_WEBHOOK_URL = 'https://tunnel.ngrok.app';

    expect(buildAgentApiRootUrl()).to.equal('https://tunnel.ngrok.app');
  });

  it('falls back to API_ROOT_URL when API_WEBHOOK_URL is empty/whitespace', () => {
    process.env.API_ROOT_URL = 'https://api.example.com';
    process.env.API_WEBHOOK_URL = '   ';

    expect(buildAgentApiRootUrl()).to.equal('https://api.example.com');
  });

  it('still reads the old name, AGENT_API_HOSTNAME, until API_WEBHOOK_URL is set', () => {
    process.env.API_ROOT_URL = 'https://api.example.com';
    delete process.env.API_WEBHOOK_URL;
    process.env.AGENT_API_HOSTNAME = 'https://old-tunnel.ngrok.app';

    expect(buildAgentApiRootUrl()).to.equal('https://old-tunnel.ngrok.app');

    process.env.API_WEBHOOK_URL = 'https://tunnel.ngrok.app';

    expect(buildAgentApiRootUrl()).to.equal('https://tunnel.ngrok.app');
  });

  it('strips a single trailing slash from the resolved root URL', () => {
    process.env.API_ROOT_URL = 'https://api.example.com/';
    delete process.env.API_WEBHOOK_URL;

    expect(buildAgentApiRootUrl()).to.equal('https://api.example.com');
  });

  it('strips multiple trailing slashes from the resolved root URL', () => {
    process.env.API_ROOT_URL = 'https://api.example.com///';
    delete process.env.API_WEBHOOK_URL;

    expect(buildAgentApiRootUrl()).to.equal('https://api.example.com');
  });

  it('throws when neither env var is set', () => {
    delete process.env.API_ROOT_URL;
    delete process.env.API_WEBHOOK_URL;

    expect(() => buildAgentApiRootUrl()).to.throw(/API_WEBHOOK_URL or API_ROOT_URL/i);
  });
});
