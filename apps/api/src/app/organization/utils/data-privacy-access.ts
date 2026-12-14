import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { DataPrivacyAccessEnum } from '@novu/application-generic';

/**
 * Throws unless the organization can use the Data privacy settings: 402 when its plan lacks them, 403 otherwise. With
 * RBAC off they can still be read.
 */
export function assertDataPrivacySettingsAvailable(
  access: DataPrivacyAccessEnum
): asserts access is DataPrivacyAccessEnum.ENABLED | DataPrivacyAccessEnum.RBAC_OFF {
  if (access === DataPrivacyAccessEnum.ENABLED || access === DataPrivacyAccessEnum.RBAC_OFF) {
    return;
  }

  if (access === DataPrivacyAccessEnum.NOT_IN_PLAN) {
    throw new HttpException('Data privacy is part of the Enterprise plan.', HttpStatus.PAYMENT_REQUIRED);
  }

  throw new ForbiddenException('Data privacy is not enabled for this organization.');
}
