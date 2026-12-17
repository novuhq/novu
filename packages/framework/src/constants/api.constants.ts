import { SIGNATURE_TOLERANCE_MS } from '@novu/bridge-signature';

export enum NovuApiEndpointsEnum {
  SYNC = '/v1/bridge/sync',
  DIFF = '/v1/bridge/diff',
}

export const SIGNATURE_TIMESTAMP_TOLERANCE = SIGNATURE_TOLERANCE_MS;
export const SIGNATURE_TIMESTAMP_TOLERANCE_MINUTES = SIGNATURE_TOLERANCE_MS / 60_000;
