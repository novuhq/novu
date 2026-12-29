import path from 'node:path';
import { expect } from 'chai';
import {
  type ControllerRoute,
  type ControllerScan,
  EXEMPT_CONTROLLERS,
  findControllerFiles,
  findRedactorFiles,
  getNoCustomerDataReason,
  isExempt,
  isMarked,
  KNOWN_LEAKS,
  type ScanViolation,
  scanControllers,
  toRepoPath,
} from './controller-scan';
import { CUSTOMER_DATA_REPOSITORIES, NO_CUSTOMER_DATA_REPOSITORIES, REACH_LISTS } from './customer-data-lists';
import {
  createReachWalker,
  findUnlistedRepositories,
  type RepositoryLists,
  UNRESOLVED_TYPE,
} from './customer-data-reach';

const UNLABELLED =
  "has neither @SensitiveResource nor @NoCustomerData: mark it @SensitiveResource(redactor) if its response can carry customer data, else @NoCustomerData('<what it returns>')";
const BOTH = 'has both @SensitiveResource and @NoCustomerData: keep one';
const NO_REASON = '@NoCustomerData needs a non-empty string literal saying what the route returns';
const FIXED_LEAK = 'is labelled, so its leak is fixed: remove it from KNOWN_LEAKS';
const STALE_LEAK = 'is in KNOWN_LEAKS but names no route';

/**
 * Every route says whether its response can carry customer data: `@SensitiveResource` masks it, `@NoCustomerData`
 * says what it returns instead. Exempt controllers (a subscriber reads their own data) say neither, and so does a
 * known leak until its ticket fixes it.
 */
function checkRouteChoices(
  scan: ControllerScan,
  exemptControllers: Record<string, string>,
  knownLeaks: Record<string, string> = {}
): ScanViolation[] {
  const routeViolations = scan.routes.flatMap((route): ScanViolation[] => {
    if (isExempt(route, exemptControllers)) {
      return [];
    }

    const marked = isMarked(route);
    const reason = getNoCustomerDataReason(scan, route);

    if (knownLeaks[route.label]) {
      return marked || reason !== undefined ? [{ route: route.label, problem: FIXED_LEAK }] : [];
    }

    if (marked && reason !== undefined) {
      return [{ route: route.label, problem: BOTH }];
    }

    if (!marked && reason === undefined) {
      return [{ route: route.label, problem: UNLABELLED }];
    }

    return reason === '' ? [{ route: route.label, problem: NO_REASON }] : [];
  });
  const routeLabels = new Set(scan.routes.map((route) => route.label));
  const staleLeaks = Object.keys(knownLeaks)
    .filter((label) => !routeLabels.has(label))
    .map((label) => ({ route: label, problem: STALE_LEAK }));

  return [...routeViolations, ...staleLeaks];
}

describe('Route choices', function () {
  // Compiling every controller takes a few seconds, more on a busy CI runner.
  this.timeout(60_000);

  const fixtures = path.join(__dirname, 'fixtures');

  describe('the label check, on fixtures', () => {
    const fixtureFile = path.join(fixtures, 'route-choices.fixture.ts');
    const route = (method: string) => `${toRepoPath(fixtureFile)}#FixtureRouteChoicesController.${method}`;
    const scan = () => scanControllers([fixtureFile], [path.join(fixtures, 'profile.redactor.fixture.ts')]);

    it('flags a route with neither label, both labels, or a reason it cannot read', () => {
      expect(checkRouteChoices(scan(), {})).to.deep.equal([
        { route: route('unlabelled'), problem: UNLABELLED },
        { route: route('both'), problem: BOTH },
        { route: route('emptyReason'), problem: NO_REASON },
        { route: route('computedReason'), problem: NO_REASON },
      ]);
    });

    it('lets an exempt controller go unlabelled', () => {
      expect(checkRouteChoices(scan(), { [toRepoPath(fixtureFile)]: 'reason' })).to.deep.equal([]);
    });

    it('lets a known leak go unlabelled until it is fixed, and flags a known leak that names no route', () => {
      const knownLeaks = {
        [route('unlabelled')]: 'NV-1: emails',
        [route('labelled')]: 'NV-2: phone numbers',
        'apps/api/src/app/gone/gone.controller.ts#GoneController.route': 'NV-3: names',
      };

      expect(checkRouteChoices(scan(), {}, knownLeaks)).to.deep.equal([
        { route: route('both'), problem: BOTH },
        { route: route('emptyReason'), problem: NO_REASON },
        { route: route('computedReason'), problem: NO_REASON },
        { route: route('labelled'), problem: FIXED_LEAK },
        { route: 'apps/api/src/app/gone/gone.controller.ts#GoneController.route', problem: STALE_LEAK },
      ]);
    });
  });

  describe('the reach walk, on fixtures', () => {
    const fixtureFile = path.join(fixtures, 'reach.fixture.ts');
    const lists: RepositoryLists = {
      customerData: { FixtureCustomerRepository: 'emails' },
      noCustomerData: { FixtureTeamRepository: 'team names' },
      reviewedLookups: { FixtureReviewedLookup: 'the team lookup' },
    };
    // The redactor fixture brings in the redaction engine, which every scan reads.
    const scan = () => scanControllers([fixtureFile], [path.join(fixtures, 'profile.redactor.fixture.ts')]);

    it('follows each route through constructors to the customer data it can reach', () => {
      const walker = createReachWalker(scan(), lists);
      const reachByMethod = Object.fromEntries(
        scan().routes.map((route) => [route.label.split('.').pop(), walker.reachOf(route)])
      );

      expect(reachByMethod).to.deep.equal({
        profiles: { reaches: 'FixtureCustomerRepository', through: ['FixtureGetProfiles'] },
        team: undefined,
        exportViaBaseClass: {
          reaches: 'FixtureCustomerRepository',
          through: ['FixtureExportProfilesAgain', 'FixtureGetProfiles'],
        },
        throughHelper: { reaches: 'FixtureCustomerRepository', through: ['FixtureGetProfiles'] },
        lookedUp: { reaches: 'ModuleRef', through: [] },
        lookedUpReviewed: undefined,
        byToken: { reaches: 'FixtureCustomerRepository', through: [] },
        byUnknownToken: { reaches: 'IFixtureMailer', through: [] },
        unlisted: { reaches: 'FixtureUnlistedRepository', through: [] },
        nothing: undefined,
        cycleService: { reaches: 'FixtureCustomerRepository', through: ['FixtureCycleService'] },
        cycleHelper: { reaches: 'FixtureCustomerRepository', through: ['FixtureCycleHelper', 'FixtureCycleService'] },
        unresolved: { reaches: UNRESOLVED_TYPE, through: [] },
      });
    });

    it('finds the same reach through a dependency cycle, whichever route it is asked about first', () => {
      const helperRoute = scan().routes.find((route) => route.handler === 'FixtureReachController.cycleHelper');
      const walker = createReachWalker(scan(), lists);

      expect(walker.reachOf(helperRoute as ControllerRoute)).to.deep.equal({
        reaches: 'FixtureCustomerRepository',
        through: ['FixtureCycleHelper', 'FixtureCycleService'],
      });
    });

    it('reports each repository on neither list, and none a repository extends', () => {
      const fixtureRepositories = findUnlistedRepositories(scan(), lists).filter((name) => name.startsWith('Fixture'));

      expect(fixtureRepositories).to.deep.equal(['FixtureUnlistedRepository']);
    });
  });

  describe('the API', () => {
    const scan = () => scanControllers(findControllerFiles(), findRedactorFiles());

    it('labels every route', () => {
      expect(checkRouteChoices(scan(), EXEMPT_CONTROLLERS, KNOWN_LEAKS)).to.deep.equal([]);
    });

    it('lists every repository as holding customer data or not', () => {
      expect(findUnlistedRepositories(scan(), REACH_LISTS)).to.deep.equal([]);
    });

    it('lists each repository on one list only', () => {
      expect(
        Object.keys(CUSTOMER_DATA_REPOSITORIES).filter((name) => name in NO_CUSTOMER_DATA_REPOSITORIES)
      ).to.deep.equal([]);
    });

    it('finds every marked route able to reach customer data', () => {
      const walker = createReachWalker(scan(), REACH_LISTS);
      const markedWithoutReach = scan()
        .routes.filter((route) => isMarked(route) && !walker.reachOf(route))
        .map((route) => route.label);

      expect(markedWithoutReach).to.deep.equal([]);
    });
  });
});
