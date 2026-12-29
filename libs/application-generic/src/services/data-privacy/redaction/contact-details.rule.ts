import { DataClassEnum, HIDDEN_VALUE } from '@novu/shared';
import { custom } from './redactor';

/**
 * An email address: a local part that doesn't start with a dot or a quote, so a quoted address keeps its quotes, and
 * a domain whose last label starts with a letter, so a version such as `pkg@1.2.3` stays. Lengths are capped as in
 * RFC 5321, which also keeps the scan linear.
 */
const EMAIL_ADDRESS = /[\p{L}\p{N}_%+-][\p{L}\p{N}_.%+'-]{0,63}@(?:[\p{L}\p{N}-]{1,63}\.)+\p{L}[\p{L}\p{N}-]{0,62}/gu;

/**
 * A phone number with its `+` country code (E.164), its digits optionally split by spaces, dots, dashes or
 * parentheses: `+14155550123`, `+1 (415) 555-0123`. A bare run of digits, such as an ID or a timestamp, has no `+`,
 * and a time zone offset (`+02:00`) starts with a zero or is too short.
 */
const PHONE_NUMBER = /\+\(?[1-9](?:[ .()-]{0,2}\d){6,14}/g;

/**
 * Free text that can quote a recipient, such as a provider's error ("…failed the check in region US-EAST-1:
 * jane@acme.com", "The 'To' number +14155550123 is not a valid phone number"). Hide reads field names, not values, so
 * these fields get a narrow pattern mask instead: while Subscriber details is hidden, each email address and
 * `+`-prefixed phone number becomes `••••••` and the rest of the text stays.
 */
export const maskContactDetails = custom<string>((text, policy) => {
  if (policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] === 'visible') {
    return text;
  }

  return text.replace(EMAIL_ADDRESS, HIDDEN_VALUE).replace(PHONE_NUMBER, HIDDEN_VALUE);
});
