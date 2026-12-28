import { BadRequestException, Logger } from '@nestjs/common';
import {
  DelayTypeEnum,
  DigestTypeEnum,
  DigestUnitEnum,
  IDelayDynamicMetadata,
  IDelayRegularMetadata,
  IDelayScheduledMetadata,
  IDigestRegularMetadata,
  IDigestTimedMetadata,
  IWorkflowStepMetadata,
  TriggerOverrides,
} from '@novu/shared';
import { differenceInMilliseconds } from 'date-fns';
import { getNestedValue } from '../../utils';
import { isRegularDigest } from '../../utils/digest';
import { DurationUtils } from '../../utils/duration-utils';
import {
  type DynamicDelayError,
  describeDynamicDelayError,
  describeDynamicDelayKeyNotFound,
} from './dynamic-delay-errors';
import { TimedDigestDelayService } from './timed-digest-delay.service';

/** A trigger's own delay, set in its `overrides.delay`: used in place of the step's when it holds a valid duration. */
type DelayOverrides = TriggerOverrides & { delay?: { amount?: unknown; unit?: unknown } };
type ValidDelayOverrides = DelayOverrides & { delay: { amount: number; unit: DigestUnitEnum } };

export class ComputeJobWaitDurationService {
  calculateDelay({
    stepMetadata,
    payload,
    overrides,
    timezone,
    sensitiveFields,
  }: {
    stepMetadata?: IWorkflowStepMetadata;
    payload: Record<string, unknown>;
    overrides?: DelayOverrides;
    timezone?: string;
    /** The run's sensitive fields: a dynamic delay's error holds `[filtered]` in place of their values. */
    sensitiveFields?: readonly string[];
  }): number {
    if (!stepMetadata) {
      throw new BadRequestException(`Step metadata not found`);
    }

    const digestType = 'type' in stepMetadata ? stepMetadata.type : null;

    if (digestType === DelayTypeEnum.SCHEDULED) {
      const { delayPath } = stepMetadata as IDelayScheduledMetadata;
      if (!delayPath) throw new BadRequestException(`Delay path not found`);

      const delayDate = payload[delayPath];
      const delay = differenceInMilliseconds(new Date(delayDate as string), new Date());

      if (delay < 0) {
        throw new BadRequestException({
          message: `Delay date at path must be a future date`,
          delayPath,
        });
      }

      return delay;
    } else if (digestType === DelayTypeEnum.DYNAMIC) {
      return this.calculateDynamicDelay(stepMetadata as IDelayDynamicMetadata, payload, sensitiveFields);
    } else if (
      digestType &&
      (digestType === DigestTypeEnum.REGULAR ||
        digestType === DigestTypeEnum.BACKOFF ||
        digestType === DelayTypeEnum.REGULAR) &&
      isRegularDigest(digestType)
    ) {
      if (this.isValidDelayOverride(overrides)) {
        return this.toMilliseconds(overrides.delay.amount, overrides.delay.unit);
      }

      const regularDigestMeta = stepMetadata as IDigestRegularMetadata;

      return this.toMilliseconds(regularDigestMeta.amount, regularDigestMeta.unit);
    } else if (digestType === DigestTypeEnum.TIMED) {
      const timedDigestMeta = stepMetadata as IDigestTimedMetadata;

      return TimedDigestDelayService.calculate({
        unit: timedDigestMeta.unit,
        amount: timedDigestMeta.amount,
        timeConfig: {
          ...timedDigestMeta.timed,
        },
        timezone,
      });
    } else if ((stepMetadata as IDelayRegularMetadata)?.unit && (stepMetadata as IDelayRegularMetadata)?.amount) {
      if (this.isValidDelayOverride(overrides)) {
        return this.toMilliseconds(overrides.delay.amount, overrides.delay.unit);
      }

      const regularDigestMeta = stepMetadata as IDelayRegularMetadata;

      return this.toMilliseconds(regularDigestMeta.amount, regularDigestMeta.unit);
    }

    return 0;
  }

  private calculateDynamicDelay(
    { dynamicKey }: IDelayDynamicMetadata,
    payload: Record<string, unknown>,
    sensitiveFields: readonly string[] | undefined
  ): number {
    if (!dynamicKey) throw new BadRequestException(`Dynamic delay key not found`);

    const value = getNestedValue<unknown>({ payload }, dynamicKey);

    if (!value) {
      throw new BadRequestException(describeDynamicDelayKeyNotFound(dynamicKey));
    }

    const failWith = (error: DynamicDelayError) =>
      new BadRequestException(describeDynamicDelayError(error, { value, dynamicKey, sensitiveFields }));

    if (typeof value === 'string' && DurationUtils.isISO8601(value)) {
      const delay = new Date(value).getTime() - Date.now();

      if (delay < 0) {
        throw failWith('pastDate');
      }

      return delay;
    }

    if (typeof value === 'object' && 'unit' in value && 'amount' in value) {
      const { amount, unit } = value;

      if (typeof amount !== 'number' || amount < 0) {
        throw failWith('invalidAmount');
      }

      try {
        return DurationUtils.convertToMilliseconds(amount, unit as string);
      } catch {
        throw failWith('invalidUnit');
      }
    }

    throw failWith('invalidFormat');
  }

  private toMilliseconds(amount: number, unit: DigestUnitEnum): number {
    Logger.debug(`Amount is: ${amount}`);
    Logger.debug(`Unit is: ${unit}`);
    Logger.verbose('Converting to milliseconds');

    let delay = 1000 * amount;
    if (unit === DigestUnitEnum.MONTHS) {
      delay *= 60 * 60 * 24 * 30;
    }
    if (unit === DigestUnitEnum.WEEKS) {
      delay *= 60 * 60 * 24 * 7;
    }
    if (unit === DigestUnitEnum.DAYS) {
      delay *= 60 * 60 * 24;
    }
    if (unit === DigestUnitEnum.HOURS) {
      delay *= 60 * 60;
    }
    if (unit === DigestUnitEnum.MINUTES) {
      delay *= 60;
    }

    Logger.verbose(`Amount of delay is: ${delay}ms.`);

    return delay;
  }

  private isValidDelayOverride(overrides: DelayOverrides | undefined): overrides is ValidDelayOverrides {
    if (!overrides?.delay) {
      return false;
    }

    const { amount, unit } = overrides.delay;

    return typeof amount === 'number' && Object.values(DigestUnitEnum).some((digestUnit) => digestUnit === unit);
  }
}
