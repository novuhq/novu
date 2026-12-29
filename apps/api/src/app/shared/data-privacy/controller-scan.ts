import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import * as ts from 'typescript';

/**
 * Reads the API's controllers with the TypeScript compiler, for the checks that keep customer data behind Hide:
 * - every route carries `@SensitiveResource(redactor)` or `@NoCustomerData('<what it returns>')`
 *   (`route-choices.spec.ts`), and one that returns a DTO with a redactor carries `@SensitiveResource`
 *   (`sensitive-routes.spec.ts`);
 * - every query field that searches customer data carries `@SearchesCustomerData` (`search-fields.spec.ts`);
 * - every repository is listed as holding customer data or not (`customer-data-lists.ts`), so the reach walk
 *   (`customer-data-reach.ts`) can tell which routes' code can reach customer data. The Author leak test
 *   (`e2e/author-leak-check.e2e-ee.ts`) calls those routes and fails if a seeded customer value comes back.
 *
 * Adding a route: label it. If its path has a parameter the seed doesn't name yet (`:mergeId`), add a value for it to
 * the `params` that `seedOrganization` returns (`e2e/leak-check-seed.ts`). If it's a write route whose code can reach
 * customer data and it answers 4xx to an empty body, give it a sample request in `e2e/leak-check-requests.ts`, or a
 * skip with a reason. A route with no member session goes in `EXEMPT_CONTROLLERS`; one that leaks and can't be fixed
 * yet goes in `KNOWN_LEAKS` with its ticket.
 */

const API_ROOT = path.resolve(__dirname, '../../../..');
const REPO_ROOT = path.resolve(API_ROOT, '../..');
const API_SOURCE_DIR = path.join(API_ROOT, 'src');
/** The Enterprise packages (`.source`), present in Enterprise checkouts only. */
const ENTERPRISE_DIR = path.join(REPO_ROOT, '.source');
/** Where pnpm installs each Enterprise package, with its dependencies. */
const ENTERPRISE_PACKAGES_DIR = path.join(REPO_ROOT, 'enterprise/packages');
/** Where the built `@novu/application-generic` declares the redactors it exports. */
const APPLICATION_GENERIC_BUILD_DIR = path.join(REPO_ROOT, 'libs/application-generic/build');
/** The engine's declarations, which every program that marks or redacts a route reads. */
const REDACTOR_DECLARATIONS = path.join('services', 'data-privacy', 'redaction', 'redactor.d.ts');

const SUBSCRIBER_JWT = 'subscriber JWT, a subscriber reads their own data';
const PUBLIC_LINK = 'a public link the person it was sent to opens, with no member session for Hide to restrict';
const SIGNED_CALLER = 'a signed machine caller, with no member session for Hide to restrict';
const PROVIDER_WEBHOOK = 'a delivery provider’s webhook, with no member session for Hide to restrict';

/** Controllers whose routes return and search customer data unmasked on purpose, with the reason. */
export const EXEMPT_CONTROLLERS: Record<string, string> = {
  'apps/api/src/app/inbox/inbox.controller.ts': SUBSCRIBER_JWT,
  'apps/api/src/app/inbox/inbox.topic.controller.ts': SUBSCRIBER_JWT,
  'apps/api/src/app/widgets/widgets.controller.ts': SUBSCRIBER_JWT,
  'apps/api/src/app/agents/web-chat/web-chat.controller.ts': SUBSCRIBER_JWT,
  'apps/api/src/app/human/human-agent-cards-public.controller.ts': PUBLIC_LINK,
  'apps/api/src/app/human/human-invites-public.controller.ts': PUBLIC_LINK,
  'apps/api/src/app/agents/email/agent-email-actions.controller.ts': PUBLIC_LINK,
  'apps/api/src/app/agents/human-relay/human-email-actions.controller.ts': PUBLIC_LINK,
  'apps/api/src/app/environments-v1/novu-bridge.controller.ts': `${SIGNED_CALLER}: Novu's bridge, signed with the environment secret key`,
  'apps/api/src/app/agents/copilot-bridge/novu-copilot-bridge.controller.ts': `${SIGNED_CALLER}: Novu's own bridge executor, signed with NOVU_SECRET_API_KEY`,
  'apps/api/src/app/agents/conversation-runtime/ingress/agent-inbound.controller.ts': `${SIGNED_CALLER}: chat platform webhooks, signed by the platform`,
  '.source/api/src/inbound-webhooks/inbound-webhooks.controller.ts': PROVIDER_WEBHOOK,
};

/**
 * Routes that send customer data to callers Hide restricts, with the ticket that fixes each. They carry neither label
 * until then; the route check fails once one does, so its entry goes with the fix.
 */
export const KNOWN_LEAKS: Record<string, string> = {};

const HTTP_METHOD_DECORATORS = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete', 'Options', 'Head', 'All', 'Search']);
/** How far into a route's response the check looks for a DTO with a redactor: the response, then three levels of fields. */
const RESPONSE_DEPTH = 3;

export type ControllerRoute = {
  /** `apps/api/src/app/subscribers/subscribers.controller.ts#SubscribersController.getSubscriber` */
  label: string;
  file: string;
  /** `SubscribersController` */
  controllerName: string;
  /** `SubscribersController.getSubscriber`, how the Author leak test matches a mounted route to its method. */
  handler: string;
  controller: ts.ClassDeclaration;
  declaration: ts.MethodDeclaration;
  decorators: string[];
};

export type ScanViolation = { route: string; problem: string };

export type ControllerScan = {
  program: ts.Program;
  checker: ts.TypeChecker;
  routes: ControllerRoute[];
  /** Names of the types with a redactor, keyed by their symbol. */
  redactedTypes: Map<ts.Symbol, string>;
};

/**
 * The controller files of the API, and of every Enterprise package when they're checked out: the Community build has
 * no `.source`, so its check covers the API alone.
 */
export function findControllerFiles(): string[] {
  return findSourceDirs().flatMap((dir) => listFiles(dir, '.controller.ts'));
}

/**
 * The files that define redactors. A controller imports the redactor of every route it marks, but not of a route it
 * forgot, so they're read on their own too.
 */
export function findRedactorFiles(): string[] {
  return findSourceDirs().flatMap((dir) => listFiles(dir, '.redactor.ts'));
}

/** `apps/api/src`, and `.source/<package>/src` for each Enterprise package checked out. */
export function findSourceDirs(): string[] {
  const enterpriseDirs = existsSync(ENTERPRISE_DIR)
    ? readdirSync(ENTERPRISE_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(ENTERPRISE_DIR, entry.name, 'src'))
        .filter(existsSync)
    : [];

  return [API_SOURCE_DIR, ...enterpriseDirs];
}

const scans = new Map<string, ControllerScan>();
/** Shared by every scan: they read mostly the same files, so each is parsed and each import resolved once. */
let compiler: { options: ts.CompilerOptions; host: ts.CompilerHost } | undefined;

/** Compiles the controllers with the API's compiler options; one compile per set of files, shared by the checks. */
export function scanControllers(controllerFiles: string[], extraFiles: string[] = []): ControllerScan {
  const key = [...controllerFiles, '|', ...extraFiles].join('\n');
  const cached = scans.get(key);
  if (cached) {
    return cached;
  }

  compiler ??= createCompiler();
  const program = ts.createProgram({ rootNames: [...controllerFiles, ...extraFiles], ...compiler });
  assertEngineDeclarationsRead(program);

  const checker = program.getTypeChecker();
  const controllerSet = new Set(controllerFiles.map((file) => path.resolve(file)));
  const routes = program
    .getSourceFiles()
    .filter((sourceFile) => controllerSet.has(path.resolve(sourceFile.fileName)))
    .flatMap((sourceFile) => findRoutes(sourceFile));

  const scan: ControllerScan = { program, checker, routes, redactedTypes: collectRedactedTypes(program, checker) };
  scans.set(key, scan);

  return scan;
}

/** The names of a node's decorators, top to bottom as written. */
export function getDecoratorNames(node: ts.HasDecorators): string[] {
  return (ts.getDecorators(node) ?? []).map(getDecoratorName);
}

/** `Query` for `@Query()`, `@Query('email')` and `@Common.Query()`. */
export function getDecoratorName(decorator: ts.Decorator): string {
  const expression = ts.isCallExpression(decorator.expression) ? decorator.expression.expression : decorator.expression;

  return ts.isPropertyAccessExpression(expression) ? expression.name.text : expression.getText();
}

/** The route carries `@SensitiveResource`, so a redactor masks its response for a caller Hide restricts. */
export function isMarked(route: ControllerRoute): boolean {
  return route.decorators.includes('SensitiveResource');
}

/** The route's controller is exempt: no member session reaches it, or a subscriber reads their own data. */
export function isExempt(
  route: ControllerRoute,
  exemptControllers: Record<string, string> = EXEMPT_CONTROLLERS
): boolean {
  return toRepoPath(route.file) in exemptControllers;
}

/**
 * What a route's `@NoCustomerData` says it returns: `undefined` without the label, and `''` when its reason isn't a
 * non-empty string literal, which a reviewer can't read in the diff.
 */
export function getNoCustomerDataReason(scan: ControllerScan, route: ControllerRoute): string | undefined {
  const label = ts
    .getDecorators(route.declaration)
    ?.find((decorator) => getDecoratorName(decorator) === 'NoCustomerData');
  if (!label) {
    return undefined;
  }

  const argument = ts.isCallExpression(label.expression) ? label.expression.arguments[0] : undefined;
  const type = argument && scan.checker.getTypeAtLocation(argument);

  return type?.isStringLiteral() ? type.value.trim() : '';
}

/** The API's compiler options, and a host that keeps the files it parsed for the next program. */
function createCompiler(): { options: ts.CompilerOptions; host: ts.CompilerHost } {
  const { config } = ts.readConfigFile(path.join(API_ROOT, 'tsconfig.json'), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent({ ...config, include: [] }, ts.sys, API_ROOT);
  const options = { ...parsed.options, noEmit: true };
  const host = createEnterpriseAwareHost(options);
  const readSourceFile = host.getSourceFile;
  const sourceFiles = new Map<string, ts.SourceFile | undefined>();

  host.getSourceFile = (fileName, ...rest) => {
    if (!sourceFiles.has(fileName)) {
      sourceFiles.set(fileName, readSourceFile(fileName, ...rest));
    }

    return sourceFiles.get(fileName);
  };

  return { options, host };
}

/**
 * A compiler host that resolves an import from `.source/<package>/…` that doesn't resolve where it is from
 * `enterprise/packages/<package>/`, where pnpm installs that package's dependencies. `pnpm symlink:submodules` links
 * them into `.source` too, but not every checkout runs it (CI's API jobs don't), and an unresolved type would read as a
 * dependency the reach walk can't follow.
 */
function createEnterpriseAwareHost(options: ts.CompilerOptions): ts.CompilerHost {
  const host = ts.createCompilerHost(options);
  const resolutions = ts.createModuleResolutionCache(
    host.getCurrentDirectory(),
    (fileName) => host.getCanonicalFileName(fileName),
    options
  );
  const resolve = (name: string, containingFile: string, reference?: ts.ResolvedProjectReference) =>
    ts.resolveModuleName(name, containingFile, options, host, resolutions, reference);

  host.resolveModuleNameLiterals = (literals, containingFile, reference) =>
    literals.map((literal) => {
      const resolved = resolve(literal.text, containingFile, reference);
      const relativeToSource = path.relative(ENTERPRISE_DIR, containingFile);
      if (resolved.resolvedModule || relativeToSource.startsWith('..')) {
        return resolved;
      }

      return resolve(literal.text, path.join(ENTERPRISE_PACKAGES_DIR, relativeToSource), reference);
    });

  return host;
}

/**
 * Refuses to check against a missing or older build of `@novu/application-generic`: the redactors it exports would go
 * unseen, and every route would pass.
 */
function assertEngineDeclarationsRead(program: ts.Program): void {
  const engineRead = program
    .getSourceFiles()
    .some(
      (sourceFile) =>
        path.resolve(sourceFile.fileName).startsWith(APPLICATION_GENERIC_BUILD_DIR) &&
        sourceFile.fileName.endsWith(REDACTOR_DECLARATIONS)
    );

  if (!engineRead) {
    throw new Error(
      `The controllers didn't resolve the redaction engine in ${toRepoPath(APPLICATION_GENERIC_BUILD_DIR)}: build @novu/application-generic first.`
    );
  }
}

/** The repository-relative path, so violations read the same on every machine. */
export function toRepoPath(file: string): string {
  return path.relative(REPO_ROOT, file);
}

function findRoutes(sourceFile: ts.SourceFile): ControllerRoute[] {
  const routes: ControllerRoute[] = [];

  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement) || !getDecoratorNames(statement).includes('Controller')) {
      continue;
    }

    for (const member of statement.members) {
      if (!ts.isMethodDeclaration(member)) {
        continue;
      }

      const decorators = getDecoratorNames(member);
      if (decorators.some((name) => HTTP_METHOD_DECORATORS.has(name))) {
        const controllerName = statement.name?.text ?? '';
        const handler = `${controllerName}.${member.name.getText()}`;
        routes.push({
          label: `${toRepoPath(sourceFile.fileName)}#${handler}`,
          file: sourceFile.fileName,
          controllerName,
          handler,
          controller: statement,
          declaration: member,
          decorators,
        });
      }
    }
  }

  return routes;
}

/**
 * The types with a redactor: each `defineRedactor<T>` in the API and the Enterprise API, and each redactor
 * `@novu/application-generic` exports (`Redactor<T>` in its declarations, or in a declaration file the scan was given).
 * A redactor of an array stands for its element type.
 */
function collectRedactedTypes(program: ts.Program, checker: ts.TypeChecker): Map<ts.Symbol, string> {
  const redacted = new Map<ts.Symbol, string>();
  const rootFiles = new Set(program.getRootFileNames().map((file) => path.resolve(file)));
  const add = (typeNode: ts.TypeNode | undefined) => {
    if (!typeNode) {
      return;
    }

    const type = checker.getTypeFromTypeNode(typeNode);
    const item = checker.isArrayType(type) ? checker.getTypeArguments(type as ts.TypeReference)[0] : type;
    const symbol = item.aliasSymbol ?? item.getSymbol();
    if (symbol && symbol.getName() !== '__type') {
      redacted.set(symbol, symbol.getName());
    }
  };

  for (const sourceFile of program.getSourceFiles()) {
    const fileName = path.resolve(sourceFile.fileName);

    if (sourceFile.isDeclarationFile) {
      const exportsRedactors = fileName.startsWith(APPLICATION_GENERIC_BUILD_DIR) || rootFiles.has(fileName);

      if (exportsRedactors && sourceFile.text.includes('Redactor<')) {
        forEachDescendant(sourceFile, (node) => {
          if (ts.isVariableDeclaration(node) && node.type) {
            add(getRedactorTypeArgument(node.type));
          }
        });
      }
    } else if (!fileName.includes(`${path.sep}node_modules${path.sep}`) && sourceFile.text.includes('defineRedactor')) {
      forEachDescendant(sourceFile, (node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'defineRedactor'
        ) {
          add(node.typeArguments?.[0]);
        }
      });
    }
  }

  return redacted;
}

/**
 * The name of the first type with a redactor that a route's response reaches: the response itself (unwrapped from
 * promises, arrays and unions) or a field of it, up to three levels down. A type with a field declared in a type
 * with a redactor reaches it too, which covers a subclass and a `Partial` or `Pick` of it. Third-party types aren't
 * walked.
 */
export function findRedactedTypeInResponse(scan: ControllerScan, route: ControllerRoute): string | undefined {
  const { checker, redactedTypes } = scan;
  const signature = checker.getSignatureFromDeclaration(route.declaration);
  if (!signature) {
    return undefined;
  }

  const visited = new Map<ts.Type, number>();

  const reach = (type: ts.Type, depth: number): string | undefined => {
    if ((visited.get(type) ?? -1) >= depth) {
      return undefined;
    }
    visited.set(type, depth);

    const parts = unwrap(checker, type);
    if (parts) {
      return firstDefined(parts, (part) => reach(part, depth));
    }

    if (!(type.flags & ts.TypeFlags.Object)) {
      return undefined;
    }

    const properties = checker.getPropertiesOfType(type);
    const redacted = getRedactedTypeName(checker, redactedTypes, type, properties);
    if (redacted || depth === 0 || isThirdParty(type)) {
      return redacted;
    }

    const fieldTypes = properties.map((property) => checker.getTypeOfSymbol(property));
    const indexType = type.getStringIndexType();

    return firstDefined(indexType ? [...fieldTypes, indexType] : fieldTypes, (field) => reach(field, depth - 1));
  };

  return reach(checker.getReturnTypeOfSignature(signature), RESPONSE_DEPTH);
}

/** What a type stands for when it wraps others: a union's members, a promise's value, an array's elements. */
function unwrap(checker: ts.TypeChecker, type: ts.Type): readonly ts.Type[] | undefined {
  if (type.isUnionOrIntersection()) {
    return type.types;
  }

  const awaited = checker.getAwaitedType(type);
  if (awaited && awaited !== type) {
    return [awaited];
  }

  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    return checker.getTypeArguments(type as ts.TypeReference);
  }

  return undefined;
}

/** The type with a redactor that this type is, or that declares one of its fields. */
function getRedactedTypeName(
  checker: ts.TypeChecker,
  redactedTypes: Map<ts.Symbol, string>,
  type: ts.Type,
  properties: ts.Symbol[]
): string | undefined {
  const symbol = type.aliasSymbol ?? type.getSymbol();
  const redacted = symbol && redactedTypes.get(symbol);

  return (
    redacted ||
    firstDefined(properties, (property) => {
      const owner = getDeclaringType(checker, property);

      return owner && redactedTypes.get(owner);
    })
  );
}

/** The class, interface or type alias a property is declared in. */
function getDeclaringType(checker: ts.TypeChecker, property: ts.Symbol): ts.Symbol | undefined {
  const owner = property.declarations?.[0]?.parent;
  const named = owner && ts.isTypeLiteralNode(owner) && ts.isTypeAliasDeclaration(owner.parent) ? owner.parent : owner;
  const isNamed =
    named && (ts.isClassDeclaration(named) || ts.isInterfaceDeclaration(named) || ts.isTypeAliasDeclaration(named));

  return isNamed && named.name ? checker.getSymbolAtLocation(named.name) : undefined;
}

function isThirdParty(type: ts.Type): boolean {
  const declaration = (type.aliasSymbol ?? type.getSymbol())?.declarations?.[0];
  const fileName = declaration?.getSourceFile().fileName ?? '';

  return fileName.includes('/node_modules/') || /\/typescript\/lib\/lib\..*\.d\.ts$/.test(fileName);
}

/**
 * The `T` of a declared `Redactor<T>`. The build writes `Redactor<T>` when the source annotates the redactor, and
 * `import("…").Redactor<T>` when it doesn't.
 */
function getRedactorTypeArgument(node: ts.TypeNode): ts.TypeNode | undefined {
  const isRedactor = (name: ts.EntityName | undefined) => !!name && ts.isIdentifier(name) && name.text === 'Redactor';

  if (ts.isTypeReferenceNode(node)) {
    return isRedactor(node.typeName) ? node.typeArguments?.[0] : undefined;
  }

  if (ts.isImportTypeNode(node) && !node.isTypeOf) {
    return isRedactor(node.qualifier) ? node.typeArguments?.[0] : undefined;
  }

  return undefined;
}

function forEachDescendant(node: ts.Node, visit: (node: ts.Node) => void): void {
  ts.forEachChild(node, (child) => {
    visit(child);
    forEachDescendant(child, visit);
  });
}

function firstDefined<T>(items: readonly T[], find: (item: T) => string | undefined): string | undefined {
  for (const item of items) {
    const found = find(item);
    if (found) {
      return found;
    }
  }

  return undefined;
}

function listFiles(dir: string, suffix: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`));
}
