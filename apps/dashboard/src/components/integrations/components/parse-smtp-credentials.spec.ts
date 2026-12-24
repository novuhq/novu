import { describe, expect, it } from 'vitest';
import { parseSmtpCredentials } from './parse-smtp-credentials';

describe('parseSmtpCredentials', () => {
  it('leaves a bare value to the field it was pasted into', () => {
    expect(parseSmtpCredentials('smtp.acme.com')).toBeUndefined();
    expect(parseSmtpCredentials('hunter2')).toBeUndefined();
    expect(parseSmtpCredentials('hello@acme.com')).toBeUndefined();
    expect(parseSmtpCredentials('SMTP_PASSWORD=hunter2')).toBeUndefined();
    expect(parseSmtpCredentials('-----BEGIN PRIVATE KEY-----\nMIIEvQ\n-----END PRIVATE KEY-----')).toBeUndefined();
  });

  it('splits a host and port', () => {
    expect(parseSmtpCredentials(' smtp.acme.com:587 ')).toEqual({
      host: 'smtp.acme.com',
      port: '587',
      encryption: 'starttls',
    });
  });

  it('reads a connection URL, decoding the user and password', () => {
    expect(parseSmtpCredentials('smtp://hello%40acme.com:p%40ss%3Aword@smtp.acme.com:587')).toEqual({
      host: 'smtp.acme.com',
      port: '587',
      user: 'hello@acme.com',
      password: 'p@ss:word',
      encryption: 'starttls',
    });
  });

  it('takes smtps, port 465 and secure=true as TLS from the start', () => {
    expect(parseSmtpCredentials('smtps://user:pass@smtp.acme.com')?.encryption).toBe('ssl');
    expect(parseSmtpCredentials('smtp://user:pass@smtp.acme.com:465')?.encryption).toBe('ssl');
    expect(parseSmtpCredentials('smtp://user:pass@smtp.acme.com:2525?secure=true')?.encryption).toBe('ssl');
    expect(parseSmtpCredentials('smtp://user:pass@smtp.acme.com:2525')?.encryption).toBeUndefined();
  });

  it('keeps a password with an unencoded @ or % whole', () => {
    expect(parseSmtpCredentials('smtp://user:p@ss%word@smtp.acme.com:587')).toMatchObject({
      host: 'smtp.acme.com',
      user: 'user',
      password: 'p@ss%word',
    });
  });

  it('reads a URL held in a variable', () => {
    expect(parseSmtpCredentials('EMAIL_SERVER="smtp://apikey:SG.abc@smtp.sendgrid.net:587"')).toEqual({
      host: 'smtp.sendgrid.net',
      port: '587',
      user: 'apikey',
      password: 'SG.abc',
      encryption: 'starttls',
    });
  });

  it('reads Nodemailer-style variables', () => {
    const text = [
      'SMTP_HOST=smtp.acme.com',
      'SMTP_PORT=465',
      'SMTP_SECURE=true',
      'SMTP_USER=hello@acme.com',
      "SMTP_PASS='hunter2' # rotate me",
      'SMTP_FROM="Acme <hello@acme.com>"',
    ].join('\n');

    expect(parseSmtpCredentials(text)).toEqual({
      host: 'smtp.acme.com',
      port: '465',
      user: 'hello@acme.com',
      password: 'hunter2',
      from: 'hello@acme.com',
      senderName: 'Acme',
      encryption: 'ssl',
    });
  });

  it('reads Laravel-style variables, where tls means STARTTLS', () => {
    const text = [
      'MAIL_MAILER=smtp',
      'MAIL_HOST=smtp.mailgun.org',
      'MAIL_PORT=2525',
      'MAIL_USERNAME=postmaster@acme.com',
      'MAIL_PASSWORD=hunter2',
      'MAIL_ENCRYPTION=tls',
      'MAIL_FROM_ADDRESS=hello@acme.com',
      'MAIL_FROM_NAME="Acme"',
    ].join('\n');

    expect(parseSmtpCredentials(text)).toEqual({
      host: 'smtp.mailgun.org',
      port: '2525',
      user: 'postmaster@acme.com',
      password: 'hunter2',
      from: 'hello@acme.com',
      senderName: 'Acme',
      encryption: 'starttls',
    });
  });

  it('reads Django-style variables, whose user and password name the host too', () => {
    const text = [
      'EMAIL_HOST=smtp.acme.com',
      'EMAIL_PORT=587',
      'EMAIL_HOST_USER=hello@acme.com',
      'EMAIL_HOST_PASSWORD=hunter2',
      'EMAIL_USE_TLS=True',
      'EMAIL_USE_SSL=False',
    ].join('\n');

    expect(parseSmtpCredentials(text)).toEqual({
      host: 'smtp.acme.com',
      port: '587',
      user: 'hello@acme.com',
      password: 'hunter2',
      encryption: 'starttls',
    });
  });

  it('splits an IP address and port', () => {
    expect(parseSmtpCredentials('203.0.113.10:2525')).toEqual({ host: '203.0.113.10', port: '2525' });
  });

  it('reads turned-off encryption as TLS only if offered, whatever the port', () => {
    const django = ['EMAIL_HOST=smtp.acme.com', 'EMAIL_PORT=25', 'EMAIL_USE_TLS=False', 'EMAIL_USE_SSL=False'];
    expect(parseSmtpCredentials(django.join('\n'))?.encryption).toBe('auto');
    expect(parseSmtpCredentials('SMTP_HOST=smtp.acme.com\nSMTP_PORT=587\nSMTP_SECURE=false')?.encryption).toBe('auto');
    // One mode on wins over another that is off, in either order.
    expect(parseSmtpCredentials('EMAIL_HOST=smtp.acme.com\nEMAIL_USE_SSL=False\nEMAIL_USE_TLS=True')?.encryption).toBe(
      'starttls'
    );
  });

  it('reads SMTP_IGNORE_TLS as no encryption, and only when it is on', () => {
    expect(parseSmtpCredentials('SMTP_HOST=smtp.acme.com\nSMTP_IGNORE_TLS=true')?.encryption).toBe('none');
    expect(parseSmtpCredentials('SMTP_HOST=smtp.acme.com\nSMTP_PORT=587\nSMTP_IGNORE_TLS=false')?.encryption).toBe(
      'starttls'
    );
  });

  it('keeps the spaces of a quoted password', () => {
    expect(parseSmtpCredentials('SMTP_HOST=smtp.acme.com\nSMTP_PASSWORD=" hunter 2 "')).toMatchObject({
      host: 'smtp.acme.com',
      password: ' hunter 2 ',
    });
  });

  it('skips commented-out lines and variables that are not about mail', () => {
    const text = [
      'DATABASE_HOST=db.acme.com',
      'DATABASE_PASSWORD=dbsecret',
      'REDIS_PORT=6379',
      '# SMTP_HOST=old.acme.com',
      'SMTP_HOST=smtp.acme.com',
      'SMTP_PORT=587',
    ].join('\n');

    expect(parseSmtpCredentials(text)).toEqual({ host: 'smtp.acme.com', port: '587', encryption: 'starttls' });
  });
});
