import { type FieldRule, when } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';

/**
 * An error's `message`, shown only for the `codes` whose text Novu words itself, without the recipient in it. Any other
 * text can come from the provider, which quotes the recipient in a format of its own.
 */
export function novuWordedFor(...codes: string[]): FieldRule<string, { code: string }> {
  return when<string, { code: string }>(
    (_message, error) => codes.includes(error.code),
    'visible',
    DataClassEnum.SUBSCRIBER_PROFILE
  );
}
