import { PermissionsEnum } from '@novu/shared';

/** The webhooks portal lets its user edit endpoints, so the API opens it only with both permissions. */
export function canOpenWebhooks(has: (params: { permission: PermissionsEnum }) => boolean): boolean {
  return has({ permission: PermissionsEnum.WEBHOOK_READ }) && has({ permission: PermissionsEnum.WEBHOOK_WRITE });
}
