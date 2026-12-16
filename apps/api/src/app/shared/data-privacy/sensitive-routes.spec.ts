import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'chai';
import {
  type ControllerScan,
  findControllerFiles,
  findRedactedTypeInResponse,
  findRedactorFiles,
  type ScanViolation,
  scanControllers,
  toRepoPath,
} from './controller-scan';

const SUBSCRIBER_JWT = 'subscriber JWT, a subscriber reads their own data';

/** Controllers whose routes return customer data unmasked on purpose, with the reason. */
const EXEMPT_CONTROLLERS: Record<string, string> = {
  'apps/api/src/app/inbox/inbox.controller.ts': SUBSCRIBER_JWT,
  'apps/api/src/app/inbox/inbox.topic.controller.ts': SUBSCRIBER_JWT,
  'apps/api/src/app/widgets/widgets.controller.ts': SUBSCRIBER_JWT,
  'apps/api/src/app/agents/web-chat/web-chat.controller.ts': SUBSCRIBER_JWT,
};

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

    if (exemptControllers[toRepoPath(route.file)]) {
      return [];
    }

    const redactedType = findRedactedTypeInResponse(scan, route);

    return redactedType ? [{ route: route.label, problem: UNMARKED(redactedType) }] : [];
  });
}

describe('Sensitive routes', () => {
  describe('the check, on fixtures', () => {
    const fixtures = path.join(__dirname, 'fixtures');
    const fixtureFile = path.join(fixtures, 'sensitive-routes.fixture.ts');
    const route = (method: string) => `${toRepoPath(fixtureFile)}#FixtureSensitiveRoutesController.${method}`;
    const scan = () => scanControllers([fixtureFile], [path.join(fixtures, 'profile.redactor.fixture.ts')]);

    it('flags each unmarked route that returns a DTO with a redactor, and a marker below another interceptor', () => {
      expect(checkSensitiveRoutes(scan(), {})).to.deep.equal([
        { route: route('unmarked'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('unmarkedList'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('unmarkedArray'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('unmarkedNested'), problem: UNMARKED('FixtureProfileDto') },
        { route: route('interceptorAfterRedaction'), problem: INTERCEPTOR_AFTER_REDACTION },
      ]);
    });

    it('lets an exempt controller return a DTO with a redactor unmarked', () => {
      const exempt = { [toRepoPath(fixtureFile)]: SUBSCRIBER_JWT };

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

    it('reads the Enterprise API too when it is checked out', () => {
      const enterpriseApi = path.resolve(__dirname, '../../../../../../.source/api/src');
      const enterpriseRoutes = scan().routes.filter((route) => route.file.startsWith(enterpriseApi));

      expect(enterpriseRoutes.length > 0).to.equal(existsSync(enterpriseApi));
    });

    it('exempts only subscriber-JWT controllers that exist', () => {
      for (const [file, reason] of Object.entries(EXEMPT_CONTROLLERS)) {
        expect(existsSync(path.resolve(__dirname, '../../../../../..', file)), file).to.equal(true);
        expect(reason).to.equal(SUBSCRIBER_JWT);
      }
    });
  });
});
