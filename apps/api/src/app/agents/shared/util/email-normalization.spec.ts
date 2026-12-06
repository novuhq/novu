import { expect } from 'chai';
import { isValidEmailForLookup, normalizeEmailForLookup } from './email-normalization';

describe('email-normalization', () => {
  describe('normalizeEmailForLookup', () => {
    it('should trim and lowercase', () => {
      expect(normalizeEmailForLookup('  User@Example.com  ')).to.equal('user@example.com');
    });
  });

  describe('isValidEmailForLookup', () => {
    it('should accept a simple email', () => {
      expect(isValidEmailForLookup('user@example.com')).to.equal(true);
    });

    it('should reject values without a domain', () => {
      expect(isValidEmailForLookup('user@')).to.equal(false);
      expect(isValidEmailForLookup('not-an-email')).to.equal(false);
    });

    it('should reject what the old pattern rejected', () => {
      for (const value of [
        '@example.com',
        'user@example',
        'user@.com',
        'user@example.',
        'a b@example.com',
        'a@b@c.d',
      ]) {
        expect(isValidEmailForLookup(value), value).to.equal(false);
      }
      expect(isValidEmailForLookup('user@mail.example.co')).to.equal(true);
    });

    it('should answer quickly for a long hostile value', () => {
      const started = Date.now();
      isValidEmailForLookup(`!@!.${'!.'.repeat(50_000)}`);
      expect(Date.now() - started).to.be.below(100);
    });
  });
});
