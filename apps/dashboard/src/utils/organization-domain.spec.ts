import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPendingOrganizationDomain,
  getOrganizationDomainFromEmail,
  getOrganizationNameFromEmail,
  isValidOrganizationDomain,
  normalizeOrganizationDomain,
  readPendingOrganizationDomain,
  storePendingOrganizationDomain,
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

describe('pending organization domain', () => {
  // The suite runs in node, so the browser storage is a map.
  beforeEach(() => {
    const items = new Map<string, string>();

    vi.stubGlobal('window', {});
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the domain only for the organization it was typed for', () => {
    storePendingOrganizationDomain('acme.com', 'org_1');

    expect(readPendingOrganizationDomain('org_1')).toBe('acme.com');
    expect(readPendingOrganizationDomain('org_2')).toBeNull();
  });

  it('returns nothing once cleared', () => {
    storePendingOrganizationDomain('acme.com', 'org_1');
    clearPendingOrganizationDomain();

    expect(readPendingOrganizationDomain('org_1')).toBeNull();
  });
});
