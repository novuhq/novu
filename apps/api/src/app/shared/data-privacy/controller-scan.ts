import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import * as ts from 'typescript';

/**
 * Reads the API's controllers with the TypeScript compiler, for the checks that keep customer data behind Hide: every
 * route that returns a DTO with a redactor carries `@SensitiveResource`, and every query field that searches customer
 * data carries `@SearchesCustomerData`.
 */

const API_ROOT = path.resolve(__dirname, '../../../..');
const REPO_ROOT = path.resolve(API_ROOT, '../..');
const API_SOURCE_DIR = path.join(API_ROOT, 'src');
/** The Enterprise API (`.source/api`), present in Enterprise checkouts only. */
const ENTERPRISE_SOURCE_DIR = path.join(REPO_ROOT, '.source/api/src');
/** Where the built `@novu/application-generic` declares the redactors it exports. */
const APPLICATION_GENERIC_BUILD_DIR = path.join(REPO_ROOT, 'libs/application-generic/build');

const HTTP_METHOD_DECORATORS = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete', 'Options', 'Head', 'All', 'Search']);
/** How far into a route's response the check looks for a DTO with a redactor: the response, then three levels of fields. */
const RESPONSE_DEPTH = 3;

export type ControllerRoute = {
  /** `apps/api/src/app/subscribers/subscribers.controller.ts#SubscribersController.getSubscriber` */
  label: string;
  file: string;
  declaration: ts.MethodDeclaration;
  decorators: string[];
};

export type ScanViolation = { route: string; problem: string };

export type ControllerScan = {
  checker: ts.TypeChecker;
  routes: ControllerRoute[];
  /** Names of the types with a redactor, keyed by their symbol. */
  redactedTypes: Map<ts.Symbol, string>;
};

/**
 * The controller files of the API, and of the Enterprise API when it's checked out: the Community build has no
 * `.source`, so its check covers the API alone.
 */
export function findControllerFiles(): string[] {
  return [API_SOURCE_DIR, ENTERPRISE_SOURCE_DIR].filter(existsSync).flatMap((dir) => listFiles(dir, '.controller.ts'));
}

/**
 * The files that define redactors. A controller imports the redactor of every route it marks, but not of a route it
 * forgot, so they're read on their own too.
 */
export function findRedactorFiles(): string[] {
  return [API_SOURCE_DIR, ENTERPRISE_SOURCE_DIR].filter(existsSync).flatMap((dir) => listFiles(dir, '.redactor.ts'));
}

const scans = new Map<string, ControllerScan>();

/** Compiles the controllers with the API's compiler options; one compile per set of files, shared by the checks. */
export function scanControllers(controllerFiles: string[], extraFiles: string[] = []): ControllerScan {
  const key = [...controllerFiles, '|', ...extraFiles].join('\n');
  const cached = scans.get(key);
  if (cached) {
    return cached;
  }

  const { config } = ts.readConfigFile(path.join(API_ROOT, 'tsconfig.json'), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent({ ...config, include: [] }, ts.sys, API_ROOT);
  const program = ts.createProgram({
    rootNames: [...controllerFiles, ...extraFiles],
    options: { ...options, noEmit: true },
  });
  const checker = program.getTypeChecker();
  const controllerSet = new Set(controllerFiles.map((file) => path.resolve(file)));
  const routes = program
    .getSourceFiles()
    .filter((sourceFile) => controllerSet.has(path.resolve(sourceFile.fileName)))
    .flatMap((sourceFile) => findRoutes(sourceFile));

  const scan: ControllerScan = { checker, routes, redactedTypes: collectRedactedTypes(program, checker) };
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
        routes.push({
          label: `${toRepoPath(sourceFile.fileName)}#${statement.name?.text}.${member.name.getText()}`,
          file: sourceFile.fileName,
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
 * `@novu/application-generic` exports (`Redactor<T>` in its declarations). A redactor of an array stands for its
 * element type.
 */
function collectRedactedTypes(program: ts.Program, checker: ts.TypeChecker): Map<ts.Symbol, string> {
  const redacted = new Map<ts.Symbol, string>();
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
      if (fileName.startsWith(APPLICATION_GENERIC_BUILD_DIR) && sourceFile.text.includes('Redactor<')) {
        forEachDescendant(sourceFile, (node) => {
          if (ts.isVariableDeclaration(node) && node.type && isTypeReferenceNamed(node.type, 'Redactor')) {
            add(node.type.typeArguments?.[0]);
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
 * promises, arrays and unions) or a field of it, up to three levels down. Third-party types aren't walked.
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

    if (type.isUnionOrIntersection()) {
      return firstDefined(type.types, (member) => reach(member, depth));
    }

    const awaited = checker.getAwaitedType(type);
    if (awaited && awaited !== type) {
      return reach(awaited, depth);
    }

    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      return firstDefined(checker.getTypeArguments(type as ts.TypeReference), (element) => reach(element, depth));
    }

    const symbol = type.aliasSymbol ?? type.getSymbol();
    const redacted = symbol && redactedTypes.get(symbol);
    if (redacted) {
      return redacted;
    }

    if (depth === 0 || !(type.flags & ts.TypeFlags.Object) || isThirdParty(type)) {
      return undefined;
    }

    const fieldTypes = checker.getPropertiesOfType(type).map((property) => checker.getTypeOfSymbol(property));
    const indexType = type.getStringIndexType();

    return firstDefined(indexType ? [...fieldTypes, indexType] : fieldTypes, (field) => reach(field, depth - 1));
  };

  return reach(checker.getReturnTypeOfSignature(signature), RESPONSE_DEPTH);
}

function isThirdParty(type: ts.Type): boolean {
  const declaration = (type.aliasSymbol ?? type.getSymbol())?.declarations?.[0];
  const fileName = declaration?.getSourceFile().fileName ?? '';

  return fileName.includes('/node_modules/') || /\/typescript\/lib\/lib\..*\.d\.ts$/.test(fileName);
}

function isTypeReferenceNamed(node: ts.TypeNode, name: string): node is ts.TypeReferenceNode {
  return ts.isTypeReferenceNode(node) && node.typeName.getText() === name;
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
