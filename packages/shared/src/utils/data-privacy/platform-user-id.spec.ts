import { describe, expect, it } from 'vitest';
import { isAddressFreePlatformUserId } from './platform-user-id';

describe('isAddressFreePlatformUserId', () => {
  it('vouches for an ID on Slack, Teams, Telegram or web chat, which names no one', () => {
    expect(isAddressFreePlatformUserId('slack:U07ABC12')).toBe(true);
    expect(isAddressFreePlatformUserId('teams:29:1a2b3c')).toBe(true);
    expect(isAddressFreePlatformUserId('telegram:123456789')).toBe(true);
    expect(isAddressFreePlatformUserId('web_chat:visitor-1')).toBe(true);
  });

  it('refuses an email address or a phone number', () => {
    expect(isAddressFreePlatformUserId('email:jane@acme.com')).toBe(false);
    expect(isAddressFreePlatformUserId('whatsapp:+14155550123')).toBe(false);
  });

  it('refuses a platform it does not know, and an ID without a platform', () => {
    expect(isAddressFreePlatformUserId('signal:+14155550123')).toBe(false);
    expect(isAddressFreePlatformUserId('jane@acme.com')).toBe(false);
    expect(isAddressFreePlatformUserId(':U07ABC12')).toBe(false);
  });

  it('refuses a missing ID or one that is not a string', () => {
    expect(isAddressFreePlatformUserId(undefined)).toBe(false);
    expect(isAddressFreePlatformUserId(null)).toBe(false);
    expect(isAddressFreePlatformUserId(42)).toBe(false);
  });
});
