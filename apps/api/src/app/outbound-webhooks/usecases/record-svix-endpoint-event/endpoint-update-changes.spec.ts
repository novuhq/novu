import { WebhookEndpointState } from '@novu/application-generic';
import { AuditActionEnum } from '@novu/shared';
import { expect } from 'chai';
import { endpointUpdateChanges, recordedEndpointUrl } from './endpoint-update-changes';

describe('recordedEndpointUrl', () => {
  it('keeps the scheme, host, port and path', () => {
    expect(recordedEndpointUrl('https://hooks.acme.com:8443/novu/events')).to.equal(
      'https://hooks.acme.com:8443/novu/events'
    );
    expect(recordedEndpointUrl('https://hooks.acme.com')).to.equal('https://hooks.acme.com');
  });

  it('drops the query string and the fragment, which can hold a key', () => {
    expect(recordedEndpointUrl('https://http-intake.logs.datadoghq.eu/api/v2/logs?dd-api-key=abc123')).to.equal(
      'https://http-intake.logs.datadoghq.eu/api/v2/logs'
    );
    expect(recordedEndpointUrl('https://hooks.acme.com?token=abc123')).to.equal('https://hooks.acme.com');
    expect(recordedEndpointUrl('https://hooks.acme.com/novu#token=abc123')).to.equal('https://hooks.acme.com/novu');
  });

  it('drops a user and password before the host', () => {
    expect(recordedEndpointUrl('https://siem:s3cret@hooks.acme.com/novu')).to.equal('https://hooks.acme.com/novu');
    expect(recordedEndpointUrl('https://abc123@hooks.acme.com')).to.equal('https://hooks.acme.com');
    expect(recordedEndpointUrl('https://siem:p@ss@hooks.acme.com/novu?x=1')).to.equal('https://hooks.acme.com/novu');
  });

  it('keeps an @ that is part of the path', () => {
    expect(recordedEndpointUrl('https://hooks.acme.com/users/@me')).to.equal('https://hooks.acme.com/users/@me');
  });
});

describe('endpointUpdateChanges', () => {
  function stateWith(url: string): WebhookEndpointState {
    return {
      settings: { url, description: 'SIEM', filterTypes: [], channels: [], rateLimit: null, disabled: false },
    };
  }

  it('compares URLs without the parts that can hold a key', () => {
    const changes = endpointUpdateChanges(
      stateWith('https://siem:first@hooks.acme.com/novu?dd-api-key=first'),
      stateWith('https://siem:second@hooks.acme.com/v2?dd-api-key=second')
    );

    expect(changes).to.deep.equal([
      {
        action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
        before: {
          url: 'https://hooks.acme.com/novu',
          description: 'SIEM',
          filterTypes: [],
          channels: [],
          rateLimit: null,
        },
        after: {
          url: 'https://hooks.acme.com/v2',
          description: 'SIEM',
          filterTypes: [],
          channels: [],
          rateLimit: null,
        },
      },
    ]);
  });

  it('shows a change to the hidden parts of the URL alone as a secret, holding neither URL', () => {
    const changes = endpointUpdateChanges(
      stateWith('https://hooks.acme.com/novu?dd-api-key=first'),
      stateWith('https://hooks.acme.com/novu?dd-api-key=second')
    );

    expect(changes).to.have.length(1);
    expect(changes[0]).to.deep.include({ action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED, secretFields: ['url'] });
    expect(changes[0].before?.url).not.to.equal(changes[0].after?.url);
    expect(JSON.stringify(changes)).not.to.match(/first|second|hooks\.acme\.com/);
  });

  it('shows nothing about the URL when it did not change', () => {
    expect(
      endpointUpdateChanges(
        stateWith('https://hooks.acme.com/novu?dd-api-key=same'),
        stateWith('https://hooks.acme.com/novu?dd-api-key=same')
      )
    ).to.deep.equal([]);
  });
});
