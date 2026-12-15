import { describe, expect, it } from 'vitest';
import {
  getOrganizationDomainFromEmail,
  getOrganizationNameFromEmail,
  isValidOrganizationDomain,
  normalizeOrganizationDomain,
} from './organization-domain';

describe('normalizeOrganizationDomain', () => {
  it('strips the protocol, www, path, query and port', () => {
    expect(normalizeOrganizationDomain('  https://www.Acme.com/pricing?x=1 ')).toBe('acme.com');
    expect(normalizeOrganizationDomain('acme.com:8080')).toBe('acme.com');
    expect(normalizeOrganizationDomain('app.acme.co.uk')).toBe('app.acme.co.uk');
  });
});

describe('isValidOrganizationDomain', () => {
  it('accepts domains and rejects everything else', () => {
    expect(isValidOrganizationDomain('acme.com')).toBe(true);
    expect(isValidOrganizationDomain('app.acme.co.uk')).toBe(true);
    expect(isValidOrganizationDomain('acme')).toBe(false);
    expect(isValidOrganizationDomain('acme .com')).toBe(false);
    expect(isValidOrganizationDomain('-acme.com')).toBe(false);
    expect(isValidOrganizationDomain('')).toBe(false);
  });
});

describe('getOrganizationDomainFromEmail', () => {
  it('returns the company domain', () => {
    expect(getOrganizationDomainFromEmail('Dana@Acme.com')).toBe('acme.com');
  });

  it('returns nothing for a personal mailbox or a malformed address', () => {
    expect(getOrganizationDomainFromEmail('dana@gmail.com')).toBe('');
    expect(getOrganizationDomainFromEmail('dana')).toBe('');
    expect(getOrganizationDomainFromEmail(undefined)).toBe('');
  });
});

describe('getOrganizationNameFromEmail', () => {
  it('names the organization after the company domain', () => {
    expect(getOrganizationNameFromEmail('dana@novu.co')).toBe('Novu');
    expect(getOrganizationNameFromEmail('Dana@Acme.com')).toBe('Acme');
    expect(getOrganizationNameFromEmail('dana@mail.acme.com')).toBe('Acme');
    expect(getOrganizationNameFromEmail('dana@blue-sky.co.uk')).toBe('Blue Sky');
  });

  it('returns nothing for a personal mailbox or a malformed address', () => {
    expect(getOrganizationNameFromEmail('dana@gmail.com')).toBe('');
    expect(getOrganizationNameFromEmail('dana')).toBe('');
    expect(getOrganizationNameFromEmail(undefined)).toBe('');
  });
});
