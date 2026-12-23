import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'chai';
import {
  type ControllerScan,
  EXEMPT_CONTROLLERS,
  findControllerFiles,
  findRedactedTypeInResponse,
  findRedactorFiles,
  findSourceDirs,
  isExempt,
  type ScanViolation,
  scanControllers,
  toRepoPath,
} from './controller-scan';

const UNMARKED = (type: string) => `returns ${type}, which has a redactor: mark the route @SensitiveResource`;
const INTERCEPTOR_AFTER_REDACTION =
  '@UseInterceptors above @SensitiveResource runs on the unmasked response: write @SensitiveResource above it';

/**
 * Every route that returns a DTO with a redactor, alone, in a list or a field up to three levels down, must carry
 * `@SensitiveResource`, written above any other `@UseInterceptors` of the route so the redaction runs first.
 */
function checkSensitiveRoutes(scan: ControllerScan, exemptControllers: Record<string, string>): ScanViolation[] {
  return scan.routes.flatMap((route): ScanViolation[] => {
    const markerIndex = route.decorators.indexOf('SensitiveResource');

    if (markerIndex >= 0) {
      const runsAfterRedaction = route.decorators.slice(0, markerIndex).includes('UseInterceptors');

      return runsAfterRedaction ? [{ route: route.label, problem: INTERCEPTOR_AFTER_REDACTION }] : [];
    }

    if (isExempt(route, exemptControllers)) {
      return [];
    }

    const redactedType = findRedactedTypeInResponse(scan, route);

    return redactedType ? [{ route: route.label, problem: UNMARKED(redactedType) }] : [];
  });
}

describe('Sensitive routes', function () {
  // Compiling every controller takes a few seconds, more on a busy CI runner.
  this.timeout(60_000);

  describe('the check, on fixtures', () => {
    const fixtures = path.join(__dirname, 'fixtures');
    const fixtureFile = path.join(fixtures, 'sensitive-routes.fixture.ts');
    const route = (method: string) => `${toRepoPath(fixtureFile)}#FixtureSensitiveRoutesController.${method}`;
    const scan = () =>
      scanControllers(
        [fixtureFile],
        [path.join(fixtures, 'profile.redactor.fixture.ts'), path.join(fixtures, 'built-profile.redactor.fixture.d.ts')]
      );

    it('flags each unmarked route that returns a DTO with a redactor, and a marker below another interceptor', () => {
      expect(checkSensitiveRoutes(scan(), {})).to.deep.equal([
        { route: route('unmarked'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('unmarkedList'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('unmarkedArray'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('unmarkedNested'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('unmarkedSubclass'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('unmarkedPartial'), problem: UNMARKED('FixtureProfileDto') },
        // A redactor a build declares as `import("…").Redactor<T>`.
        { route: route('unmarkedBuilt'), problem: UNMARKED('FixtureBuiltProfileDto') },
        { route: route('interceptorAfterRedaction'), problem: INTERCEPTOR_AFTER_REDACTION },
      ]);
    });

    it('lets an exempt controller return a DTO with a redactor unmarked', () => {
      const exempt = { [toRepoPath(fixtureFile)]: 'reason' };

      expect(checkSensitiveRoutes(scan(), exempt)).to.deep.equal([
        { route: route('interceptorAfterRedaction'), problem: INTERCEPTOR_AFTER_REDACTION },
      ]);
    });
  });

  describe('the API', () => {
    const scan = () => scanControllers(findControllerFiles(), findRedactorFiles());

    it('marks every route that returns a DTO with a redactor', () => {
      expect(checkSensitiveRoutes(scan(), EXEMPT_CONTROLLERS)).to.deep.equal([]);
    });

    it('reads the controllers of every Enterprise package checked out', () => {
      const enterpriseDirs = findSourceDirs().filter((dir) => toRepoPath(dir).startsWith('.source'));
      const routeFiles = new Set(scan().routes.map((route) => route.file));

      for (const dir of enterpriseDirs) {
        const routesInDir = [...routeFiles].filter((file) => file.startsWith(dir));
        const controllersInDir = findControllerFiles().filter((file) => file.startsWith(dir));

        expect(routesInDir.length > 0, toRepoPath(dir)).to.equal(controllersInDir.length > 0);
      }
    });

    it('exempts only controllers that exist', () => {
      const repoRoot = path.resolve(__dirname, '../../../../../..');
      /*
       * A Community clone keeps `.source` as an empty folder, so an Enterprise controller's entry is checked only where
       * its package's source is checked out: `.source/<package>/src`.
       */
      const packageSourceCheckedOut = (file: string) => existsSync(path.join(repoRoot, ...file.split('/').slice(0, 3)));
      const files = Object.keys(EXEMPT_CONTROLLERS).filter(
        (file) => !file.startsWith('.source/') || packageSourceCheckedOut(file)
      );

      for (const file of files) {
        expect(existsSync(path.join(repoRoot, file)), file).to.equal(true);
      }
    });
  });
});
