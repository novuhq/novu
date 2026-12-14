import { SESEmailProvider } from '@novu/providers';
import { SESHandler } from './ses.handler';

vi.mock('@novu/providers', () => ({ SESEmailProvider: vi.fn() }));

const credentials = {
  apiKey: 'AKIA123',
  secretKey: 'secret',
  user: 'smtp-user',
  password: 'smtp-password',
  region: 'eu-west-1',
  senderName: 'Acme',
};

describe('SESHandler', () => {
  beforeEach(() => {
    vi.mocked(SESEmailProvider).mockClear();
  });

  it('uses the access key when no auth method is set, even if SMTP credentials exist', () => {
    new SESHandler().buildProvider(credentials, 'hello@acme.com');

    expect(SESEmailProvider).toHaveBeenCalledWith({
      region: 'eu-west-1',
      accessKeyId: 'AKIA123',
      secretAccessKey: 'secret',
      senderName: 'Acme',
      from: 'hello@acme.com',
      configurationSetName: undefined,
    });
  });

  it('uses the SMTP username, password and host for the smtp auth method', () => {
    new SESHandler().buildProvider(
      { ...credentials, authMethod: 'smtp', host: 'email-smtp.eu-west-1.amazonaws.com' },
      'hello@acme.com'
    );

    expect(SESEmailProvider).toHaveBeenCalledWith({
      region: 'eu-west-1',
      authMethod: 'smtp',
      user: 'smtp-user',
      password: 'smtp-password',
      host: 'email-smtp.eu-west-1.amazonaws.com',
      senderName: 'Acme',
      from: 'hello@acme.com',
      configurationSetName: undefined,
    });
  });
});
