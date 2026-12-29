import { DelayTypeEnum, DigestUnitEnum, FILTERED_VALUE } from '@novu/shared';
import { addSeconds } from 'date-fns';
import { ComputeJobWaitDurationService } from './compute-job-wait-duration.service';

describe('Compute Job Wait Duration Service', () => {
  const computeJobWaitDurationService = new ComputeJobWaitDurationService();

  describe('toMilliseconds', () => {
    it('should convert seconds to milliseconds', () => {
      const result = (computeJobWaitDurationService as any).toMilliseconds(5, DigestUnitEnum.SECONDS);
      expect(result).toEqual(5000);
    });

    it('should convert minutes to milliseconds', () => {
      const result = (computeJobWaitDurationService as any).toMilliseconds(5, DigestUnitEnum.MINUTES);
      expect(result).toEqual(300000);
    });

    it('should convert hours to milliseconds', () => {
      const result = (computeJobWaitDurationService as any).toMilliseconds(5, DigestUnitEnum.HOURS);
      expect(result).toEqual(18000000);
    });

    it('should convert days to milliseconds', () => {
      const result = (computeJobWaitDurationService as any).toMilliseconds(1, DigestUnitEnum.DAYS);
      expect(result).toEqual(86400000);
    });
  });

  describe('calculateDelay - Dynamic Delay', () => {
    it('should calculate delay from ISO-8601 timestamp in payload', () => {
      const futureTime = addSeconds(new Date(), 10);
      const stepMetadata = {
        type: DelayTypeEnum.DYNAMIC,
        dynamicKey: 'payload.scheduledTime',
      } as const;
      const payload = {
        scheduledTime: futureTime.toISOString(),
      };

      const delay = computeJobWaitDurationService.calculateDelay({
        stepMetadata,
        payload,
        overrides: {},
      });

      expect(delay).toBeGreaterThan(9000);
      expect(delay).toBeLessThan(11000);
    });

    it('should calculate delay from duration object in payload', () => {
      const stepMetadata = {
        type: DelayTypeEnum.DYNAMIC,
        dynamicKey: 'payload.delayWindow',
      } as const;
      const payload = {
        delayWindow: {
          amount: 5,
          unit: 'minutes',
        },
      };

      const delay = computeJobWaitDurationService.calculateDelay({
        stepMetadata,
        payload,
        overrides: {},
      });

      expect(delay).toEqual(300000);
    });

    it('should throw error when dynamic key is not found in payload', () => {
      const stepMetadata = {
        type: DelayTypeEnum.DYNAMIC,
        dynamicKey: 'payload.missingKey',
      } as const;
      const payload = {
        otherField: 'value',
      };

      expect(() => {
        computeJobWaitDurationService.calculateDelay({
          stepMetadata,
          payload,
          overrides: {},
        });
      }).toThrow('not found in payload');
    });

    it('should throw error when timestamp is in the past', () => {
      const pastTime = addSeconds(new Date(), -10);
      const stepMetadata = {
        type: DelayTypeEnum.DYNAMIC,
        dynamicKey: 'payload.scheduledTime',
      } as const;
      const payload = {
        scheduledTime: pastTime.toISOString(),
      };

      expect(() => {
        computeJobWaitDurationService.calculateDelay({
          stepMetadata,
          payload,
          overrides: {},
        });
      }).toThrow('must be a future date');
    });

    it('should throw error for invalid timestamp format', () => {
      const stepMetadata = {
        type: DelayTypeEnum.DYNAMIC,
        dynamicKey: 'payload.scheduledTime',
      } as const;
      const payload = {
        scheduledTime: 'invalid-timestamp',
      };

      expect(() => {
        computeJobWaitDurationService.calculateDelay({
          stepMetadata,
          payload,
          overrides: {},
        });
      }).toThrow('not a valid format');
    });

    it('should throw error for invalid duration object', () => {
      const stepMetadata = {
        type: DelayTypeEnum.DYNAMIC,
        dynamicKey: 'payload.delayWindow',
      } as const;
      const payload = {
        delayWindow: {
          amount: 5,
          unit: 'invalid-unit',
        },
      };

      expect(() => {
        computeJobWaitDurationService.calculateDelay({
          stepMetadata,
          payload,
          overrides: {},
        });
      }).toThrow('Invalid time unit');
    });

    it('should throw error for negative amount in duration object', () => {
      const stepMetadata = {
        type: DelayTypeEnum.DYNAMIC,
        dynamicKey: 'payload.delayWindow',
      } as const;
      const payload = {
        delayWindow: {
          amount: -5,
          unit: 'minutes',
        },
      };

      expect(() => {
        computeJobWaitDurationService.calculateDelay({
          stepMetadata,
          payload,
          overrides: {},
        });
      }).toThrow('Invalid amount');
    });

    it('should support nested payload keys', () => {
      const stepMetadata = {
        type: DelayTypeEnum.DYNAMIC,
        dynamicKey: 'payload.config.delaySettings',
      } as const;
      const payload = {
        config: {
          delaySettings: {
            amount: 3,
            unit: 'hours',
          },
        },
      };

      const delay = computeJobWaitDurationService.calculateDelay({
        stepMetadata,
        payload,
        overrides: {},
      });

      expect(delay).toEqual(10800000);
    });
  });

  describe('calculateDelay - errors of a dynamic delay that reads a sensitive field', () => {
    const SECRET = 'tok_4821';
    const PAST_DATE = '2020-01-01T00:00:00.000Z';

    function failDelay(value: unknown, options: { dynamicKey?: string; sensitiveFields?: string[] } = {}): Error {
      const { dynamicKey = 'payload.tokenExpiry', sensitiveFields } = options;
      const [, ...path] = dynamicKey.split('.');
      const payload = path.reduceRight<unknown>((nested, key) => ({ [key]: nested }), value) as Record<string, unknown>;

      try {
        computeJobWaitDurationService.calculateDelay({
          stepMetadata: { type: DelayTypeEnum.DYNAMIC, dynamicKey },
          payload,
          overrides: {},
          sensitiveFields,
        });
      } catch (error) {
        return error as Error;
      }

      throw new Error('The delay did not fail');
    }

    const cases = [
      {
        name: 'an invalid format',
        value: SECRET,
        quoted: `"${SECRET}"`,
        message: (quoted: string) =>
          `Dynamic delay value '${quoted}' is not a valid format. Expected ISO-8601 timestamp or duration object { amount: number, unit: string }`,
      },
      {
        name: 'a date in the past',
        value: PAST_DATE,
        quoted: PAST_DATE,
        message: (quoted: string) => `Dynamic delay timestamp '${quoted}' must be a future date`,
      },
      {
        name: 'an invalid amount',
        value: { amount: SECRET, unit: 'minutes' },
        quoted: SECRET,
        message: (quoted: string) => `Invalid amount '${quoted}' in dynamic delay`,
      },
      {
        name: 'an invalid unit',
        value: { amount: 5, unit: SECRET },
        quoted: SECRET,
        message: (quoted: string) => `Invalid time unit '${quoted}' in dynamic delay`,
      },
    ];

    for (const { name, value, quoted, message } of cases) {
      it(`holds [filtered] in place of the value for ${name}, in the message and the stack`, () => {
        const error = failDelay(value, { sensitiveFields: ['token'] });

        expect(error.message).toEqual(message(FILTERED_VALUE));
        expect(error.stack).toContain(message(FILTERED_VALUE));
        expect(error.stack).not.toContain(quoted);
      });

      it(`holds [filtered] for ${name} when a parent of the key matches`, () => {
        const error = failDelay(value, { dynamicKey: 'payload.token.config.wait', sensitiveFields: ['token'] });

        expect(error.message).toEqual(message(FILTERED_VALUE));
      });

      it(`quotes the value for ${name} when no word matches, or the run has no words`, () => {
        expect(failDelay(value, { sensitiveFields: ['otp'] }).message).toEqual(message(quoted));
        expect(failDelay(value, { sensitiveFields: [] }).message).toEqual(message(quoted));
        expect(failDelay(value).message).toEqual(message(quoted));
      });
    }

    it('replaces only the inner value whose key matches', () => {
      const options = { dynamicKey: 'payload.config', sensitiveFields: ['token', 'amount'] };

      expect(failDelay({ token: SECRET, retries: 3 }, options).message).toContain(
        `'${JSON.stringify({ token: FILTERED_VALUE, retries: 3 })}'`
      );
      expect(failDelay({ amount: SECRET, unit: 'minutes' }, options).message).toEqual(
        `Invalid amount '${FILTERED_VALUE}' in dynamic delay`
      );
      expect(failDelay({ amount: 5, unit: 'fortnights' }, options).message).toEqual(
        "Invalid time unit 'fortnights' in dynamic delay"
      );
    });

    it('names a missing key, but quotes nothing when the key was rendered to its value', () => {
      const failKey = (dynamicKey: string) => {
        const calculate = () =>
          computeJobWaitDurationService.calculateDelay({
            stepMetadata: { type: DelayTypeEnum.DYNAMIC, dynamicKey },
            payload: { tokenExpiry: SECRET },
          });

        return expect(calculate);
      };

      failKey('payload.missing').toThrow("Dynamic delay key 'payload.missing' not found in payload");
      failKey(SECRET).toThrow('Dynamic delay key not found in payload. Expected a path such as payload.sendAt');
      failKey(SECRET).not.toThrow(SECRET);
      failKey('payloads').not.toThrow('payloads');
    });

    it("doesn't take the payload itself for a field of the run", () => {
      expect(failDelay(SECRET, { sensitiveFields: ['payload'] }).message).toContain(SECRET);
    });

    it('returns the same delay as without words when the value is valid', () => {
      const delay = computeJobWaitDurationService.calculateDelay({
        stepMetadata: { type: DelayTypeEnum.DYNAMIC, dynamicKey: 'payload.tokenExpiry' },
        payload: { tokenExpiry: { amount: 5, unit: 'minutes' } },
        overrides: {},
        sensitiveFields: ['token', 'amount', 'unit'],
      });

      expect(delay).toEqual(300000);
    });
  });
});
