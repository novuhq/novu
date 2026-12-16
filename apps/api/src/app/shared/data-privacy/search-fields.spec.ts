import path from 'node:path';
import { expect } from 'chai';
import * as ts from 'typescript';
import {
  type ControllerScan,
  findControllerFiles,
  findRedactorFiles,
  getDecoratorName,
  getDecoratorNames,
  type ScanViolation,
  scanControllers,
  toRepoPath,
} from './controller-scan';

/** Query field names that search customer data unless the field says otherwise. */
const SEARCH_FIELD_NAMES = new Set([
  'email',
  'emails',
  'phone',
  'name',
  'firstName',
  'lastName',
  'search',
  'payload',
  'data',
]);

/** Query fields with one of those names that search something other than customer data, with the reason. */
const SAFE_SEARCH_FIELDS: Record<string, string> = {
  'ListTopicsQueryDto.name': 'a topic name, which Hide leaves visible',
  'ListContextsQueryDto.search': 'searches context types and IDs; context data has no Hide option',
  'ListDomainsQueryDto.name': 'an inbound email domain name',
  'GetEnvironmentVariablesRequestDto.search': 'searches environment variable keys',
  'CheckInboxAddressQueryDto.email': 'the member’s own email, to suggest a free inbox handle; searches no stored data',
};

/** Subscriber-JWT controllers: a subscriber searches their own data. */
const EXEMPT_CONTROLLERS = new Set([
  'apps/api/src/app/inbox/inbox.controller.ts',
  'apps/api/src/app/inbox/inbox.topic.controller.ts',
  'apps/api/src/app/widgets/widgets.controller.ts',
  'apps/api/src/app/agents/web-chat/web-chat.controller.ts',
]);

const UNMARKED = (field: string) =>
  `${field} searches customer data: mark it @SearchesCustomerData(DataClassEnum.…), or add it to SAFE_SEARCH_FIELDS with the reason`;
const NAMED_PARAMETER = (name: string) =>
  `@Query('${name}') searches customer data outside a query DTO, where Hide can't refuse it: read it from a query DTO`;

/**
 * Every field of a route's `@Query()` DTO named like customer data carries `@SearchesCustomerData`, so a caller Hide
 * restricts can't find a hidden value by searching for it. Each field is reported once, at the first route using it.
 */
function checkSearchFields(
  scan: ControllerScan,
  safeFields: Record<string, string>,
  exemptControllers: Set<string>
): ScanViolation[] {
  const violations = new Map<string, ScanViolation>();

  for (const route of scan.routes) {
    if (exemptControllers.has(toRepoPath(route.file))) {
      continue;
    }

    for (const parameter of route.declaration.parameters) {
      const query = ts.getDecorators(parameter)?.find((decorator) => getDecoratorName(decorator) === 'Query');
      if (!query || !ts.isCallExpression(query.expression)) {
        continue;
      }

      const [name] = query.expression.arguments;
      if (name) {
        if (ts.isStringLiteral(name) && SEARCH_FIELD_NAMES.has(name.text)) {
          violations.set(`${route.label}:${name.text}`, { route: route.label, problem: NAMED_PARAMETER(name.text) });
        }
        continue;
      }

      for (const property of scan.checker.getPropertiesOfType(scan.checker.getTypeAtLocation(parameter))) {
        const field = describeField(property);
        if (!SEARCH_FIELD_NAMES.has(property.getName()) || safeFields[field] || isMarked(property)) {
          continue;
        }

        if (!violations.has(field)) {
          violations.set(field, { route: route.label, problem: UNMARKED(field) });
        }
      }
    }
  }

  return [...violations.values()];
}

/** `ListSubscribersQueryDto.email`: the class that declares the field, which may be a base of the route's DTO. */
function describeField(property: ts.Symbol): string {
  const owner = property.declarations?.[0]?.parent;
  const ownerName =
    owner && (ts.isClassDeclaration(owner) || ts.isInterfaceDeclaration(owner)) ? owner.name?.text : undefined;

  return `${ownerName ?? '(inline type)'}.${property.getName()}`;
}

function isMarked(property: ts.Symbol): boolean {
  return (property.declarations ?? []).some(
    (declaration) =>
      ts.canHaveDecorators(declaration) && getDecoratorNames(declaration).includes('SearchesCustomerData')
  );
}

describe('Search fields', () => {
  it('flags each query field named like customer data without the mark, inherited ones included', () => {
    const fixtureFile = path.join(__dirname, 'fixtures', 'search-fields.fixture.ts');
    const route = (method: string) => `${toRepoPath(fixtureFile)}#FixtureSearchFieldsController.${method}`;

    const violations = checkSearchFields(
      scanControllers([fixtureFile]),
      { 'FixtureSearchQueryDto.name': 'searches the fixture by its own name' },
      new Set()
    );

    expect(violations).to.deep.equal([
      { route: route('list'), problem: UNMARKED('FixtureSearchQueryDto.phone') },
      { route: route('list'), problem: UNMARKED('FixtureBaseSearchQueryDto.search') },
      { route: route('listByEmail'), problem: NAMED_PARAMETER('email') },
    ]);
  });

  it('finds every query field of the API that searches customer data marked or listed as safe', () => {
    const scan = scanControllers(findControllerFiles(), findRedactorFiles());

    expect(checkSearchFields(scan, SAFE_SEARCH_FIELDS, EXEMPT_CONTROLLERS)).to.deep.equal([]);
  });
});
