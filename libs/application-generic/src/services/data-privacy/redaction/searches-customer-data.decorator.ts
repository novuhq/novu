import type { DataClassEnum } from '@novu/shared';

const SEARCHES_CUSTOMER_DATA = 'novu:searchesCustomerData';

export type CustomerDataSearchField = { property: string; dataClasses: DataClassEnum[] };

/**
 * Marks a query DTO field that filters by customer data, such as an email address, with every data class it searches.
 * A caller Hide restricts gets a 403 when they use it while any of those classes is hidden, so they can't find a
 * hidden value by searching for it.
 */
export function SearchesCustomerData(...dataClasses: [DataClassEnum, ...DataClassEnum[]]): PropertyDecorator {
  return (target, property) => {
    const fields = getCustomerDataSearchFields(target.constructor);
    Reflect.defineMetadata(SEARCHES_CUSTOMER_DATA, [...fields, { property: String(property), dataClasses }], target);
  };
}

/** The fields of a query DTO, inherited ones included, marked with `@SearchesCustomerData`. */
export function getCustomerDataSearchFields(dto: unknown): CustomerDataSearchField[] {
  if (typeof dto !== 'function') {
    return [];
  }

  return Reflect.getMetadata(SEARCHES_CUSTOMER_DATA, dto.prototype) ?? [];
}
