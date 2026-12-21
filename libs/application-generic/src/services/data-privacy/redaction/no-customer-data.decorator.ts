import { SetMetadata } from '@nestjs/common';

/**
 * The metadata key `@NoCustomerData` stores its reason under. Nothing reads it at run time: the route check reads the
 * decorator from the source, as it does `@SensitiveResource`.
 */
export const NO_CUSTOMER_DATA = 'novu:noCustomerData';

/**
 * Marks a route whose response carries no customer data, with what it returns instead, such as "workflow definitions
 * the team wrote". Every route carries this or `@SensitiveResource`: the route check fails a route with neither, both,
 * or a reason that isn't a non-empty string literal. It changes nothing at run time. The Author leak test still calls a
 * route whose code can reach customer data, to prove the label right.
 */
export function NoCustomerData(reason: string): MethodDecorator {
  return SetMetadata(NO_CUSTOMER_DATA, reason);
}
