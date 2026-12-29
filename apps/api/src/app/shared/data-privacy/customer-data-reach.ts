import * as ts from 'typescript';
import { type ControllerRoute, type ControllerScan, getDecoratorNames } from './controller-scan';

/** What the reach walk reads: repository class names, each with what its records hold, and reviewed lookups. */
export type RepositoryLists = {
  /** Repositories whose records hold customer data: what Hide hides. */
  customerData: Record<string, string>;
  /** Repositories whose records hold none. */
  noCustomerData: Record<string, string>;
  /** Classes whose run-time lookups were reviewed to reach no customer data. */
  reviewedLookups: Record<string, string>;
};

/**
 * Where a route's code can reach customer data: the listed repository, or what the walk couldn't follow (a service
 * looked up at run time, an interface nothing implements, an unlisted repository), and the classes on the way, from
 * the controller's dependency down.
 */
export type CustomerDataReach = { reaches: string; through: string[] };

export type ReachWalker = {
  reachOf(route: ControllerRoute): CustomerDataReach | undefined;
};

/** A dependency: something the walk stops at, or a class whose own dependencies it follows. */
type Edge = { reach: CustomerDataReach } | { next: ts.Symbol };

/** Looks services up at run time, so the walk can't tell what a route reaches through it. */
const RUNTIME_LOOKUPS = new Set(['ModuleRef']);
/**
 * What a dependency typed `any` reaches, such as one whose import the compiler can't resolve (a package that isn't
 * built or linked in this checkout): the walk can't follow it, so it counts as reaching.
 */
export const UNRESOLVED_TYPE = 'a dependency the compiler could not resolve';
const REPOSITORY_SUFFIX = 'Repository';

/**
 * Follows a route the way Nest wires it: from each `this.<field>` its method uses, and the controller methods it calls,
 * to that field's class, then through each class's constructor parameters, until a repository. A repository listed as
 * holding customer data makes the route able to reach it; one listed as holding none ends that branch. What the walk
 * can't follow counts as able to reach, so it fails safe: a run-time lookup (`ModuleRef`) outside the reviewed classes,
 * an interface no class implements, an unlisted repository, a type the compiler couldn't resolve.
 *
 * Classes depend on each other in cycles (`forwardRef`), so the walk first records each class's dependencies, then
 * marks the classes that reach customer data until no more change: the answer doesn't depend on the order routes are
 * asked in.
 */
export function createReachWalker(scan: ControllerScan, lists: RepositoryLists): ReachWalker {
  const { checker } = scan;
  const edgesByClass = new Map<ts.Symbol, Edge[]>();
  const reachByClass = new Map<ts.Symbol, CustomerDataReach>();
  let implementations: Map<ts.Symbol, ts.Symbol[]> | undefined;

  /** `owner` is the class or controller the dependency is injected into. */
  const edgesOfType = (type: ts.Type, owner: string): Edge[] =>
    type.flags & ts.TypeFlags.Any
      ? [{ reach: { reaches: UNRESOLVED_TYPE, through: [] } }]
      : (type.isUnion() ? type.types : [type]).flatMap((part) =>
          edgesOfSymbol(part.aliasSymbol ?? part.getSymbol(), owner)
        );

  const edgesOfSymbol = (symbol: ts.Symbol | undefined, owner: string): Edge[] => {
    if (!symbol) {
      return [];
    }

    const name = symbol.getName();
    if (RUNTIME_LOOKUPS.has(name)) {
      return owner in lists.reviewedLookups ? [] : [{ reach: { reaches: name, through: [] } }];
    }

    if (isThirdParty(symbol) || name in lists.noCustomerData) {
      return [];
    }

    const isClass = !!(symbol.flags & ts.SymbolFlags.Class);
    if (name in lists.customerData || (isClass && name.endsWith(REPOSITORY_SUFFIX))) {
      return [{ reach: { reaches: name, through: [] } }];
    }

    if (isClass) {
      recordClass(symbol);

      return [{ next: symbol }];
    }

    return symbol.flags & ts.SymbolFlags.Interface ? edgesOfInterface(symbol, owner) : [];
  };

  /** An interface reaches what the classes implementing it reach, or counts as reaching when none does. */
  const edgesOfInterface = (symbol: ts.Symbol, owner: string): Edge[] => {
    implementations ??= findImplementations(scan);
    const classes = implementations.get(symbol) ?? [];

    return classes.length
      ? classes.flatMap((implementation) => edgesOfSymbol(implementation, owner))
      : [{ reach: { reaches: symbol.getName(), through: [] } }];
  };

  /** Records a class's dependencies, and theirs, once each. */
  const recordClass = (symbol: ts.Symbol): void => {
    if (edgesByClass.has(symbol)) {
      return;
    }

    edgesByClass.set(symbol, []);
    edgesByClass.set(
      symbol,
      getDependencyTypes(checker, symbol).flatMap((type) => edgesOfType(type, symbol.getName()))
    );
  };

  const reachOfEdge = (edge: Edge): CustomerDataReach | undefined =>
    'reach' in edge ? edge.reach : reachByClass.get(edge.next);

  /** Marks each recorded class that reaches customer data, directly or through another class, until no more change. */
  const markReachingClasses = (): void => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [symbol, edges] of edgesByClass) {
        const reach = reachByClass.has(symbol) ? undefined : edges.map(reachOfEdge).find(Boolean);
        if (reach) {
          reachByClass.set(symbol, { reaches: reach.reaches, through: [symbol.getName(), ...reach.through] });
          changed = true;
        }
      }
    }
  };

  return {
    reachOf(route) {
      const fields = getControllerFields(checker, route.controller);
      const edges = [...findUsedFields(route, fields)].flatMap((field) =>
        edgesOfType(fields.get(field) as ts.Type, route.controllerName)
      );
      markReachingClasses();

      return edges.map(reachOfEdge).find(Boolean);
    },
  };
}

/**
 * The repository classes the program declares that are on neither list, sorted. A class other repositories extend is a
 * base, not a repository of its own records, so it needs no entry.
 */
export function findUnlistedRepositories(scan: ControllerScan, lists: RepositoryLists): string[] {
  const repositories = ownClassDeclarations(scan).filter((declaration) =>
    declaration.name?.text.endsWith(REPOSITORY_SUFFIX)
  );
  const bases = new Set(
    repositories.flatMap((declaration) =>
      (declaration.heritageClauses ?? [])
        .filter((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)
        .flatMap((clause) => clause.types.map((type) => type.expression.getText()))
    )
  );
  const names = new Set(repositories.map((declaration) => declaration.name?.text ?? ''));

  return [...names]
    .filter((name) => !bases.has(name) && !(name in lists.customerData) && !(name in lists.noCustomerData))
    .sort();
}

/** A class's constructor parameters, its base class's when it has no constructor, and its `@Inject()` properties. */
function getDependencyTypes(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Type[] {
  const declaration = symbol.declarations?.find(ts.isClassDeclaration);
  if (!declaration) {
    return [];
  }

  const injected = declaration.members
    .filter((member) => ts.isPropertyDeclaration(member) && getDecoratorNames(member).includes('Inject'))
    .map((member) => checker.getTypeAtLocation(member));
  const classConstructor = declaration.members.find(ts.isConstructorDeclaration);
  if (classConstructor) {
    return [...classConstructor.parameters.map((parameter) => checker.getTypeAtLocation(parameter)), ...injected];
  }

  const [base] = checker.getBaseTypes(checker.getDeclaredTypeOfSymbol(symbol) as ts.InterfaceType);
  const baseSymbol = base?.getSymbol();

  return [...(baseSymbol ? getDependencyTypes(checker, baseSymbol) : []), ...injected];
}

/** The controller's properties and constructor parameters, by name. */
function getControllerFields(checker: ts.TypeChecker, controller: ts.ClassDeclaration): Map<string, ts.Type> {
  const fields = new Map<string, ts.Type>();
  const classConstructor = controller.members.find(ts.isConstructorDeclaration);
  const declarations = [
    ...controller.members.filter(ts.isPropertyDeclaration),
    ...(classConstructor?.parameters ?? []),
  ];

  for (const declaration of declarations) {
    if (ts.isIdentifier(declaration.name)) {
      fields.set(declaration.name.text, checker.getTypeAtLocation(declaration));
    }
  }

  return fields;
}

/** The fields a route's method uses through `this`, directly or in the controller methods it calls. */
function findUsedFields(route: ControllerRoute, fields: Map<string, ts.Type>): Set<string> {
  const methods = new Map(
    route.controller.members.filter(ts.isMethodDeclaration).map((method) => [method.name.getText(), method])
  );
  const used = new Set<string>();
  const visited = new Set<ts.Node>([route.declaration]);

  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const name = node.name.text;
      const method = methods.get(name);
      if (fields.has(name)) {
        used.add(name);
      } else if (method && !visited.has(method)) {
        visited.add(method);
        visit(method);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(route.declaration);

  return used;
}

/** The classes that implement each interface, for a dependency injected by a token and typed by its interface. */
function findImplementations(scan: ControllerScan): Map<ts.Symbol, ts.Symbol[]> {
  const implementations = new Map<ts.Symbol, ts.Symbol[]>();

  for (const declaration of ownClassDeclarations(scan)) {
    const classSymbol = declaration.name && scan.checker.getSymbolAtLocation(declaration.name);
    if (!classSymbol) {
      continue;
    }

    for (const implemented of getImplementedInterfaces(scan.checker, declaration)) {
      implementations.set(implemented, [...(implementations.get(implemented) ?? []), classSymbol]);
    }
  }

  return implementations;
}

/** The top-level classes of the program's own files: the API, the Enterprise packages and the built libraries. */
function ownClassDeclarations(scan: ControllerScan): ts.ClassDeclaration[] {
  return scan.program
    .getSourceFiles()
    .filter((file) => !scan.program.isSourceFileDefaultLibrary(file) && !isThirdPartyFile(file.fileName))
    .flatMap((file) => file.statements.filter(ts.isClassDeclaration));
}

function getImplementedInterfaces(checker: ts.TypeChecker, declaration: ts.ClassDeclaration): ts.Symbol[] {
  return (declaration.heritageClauses ?? [])
    .filter((clause) => clause.token === ts.SyntaxKind.ImplementsKeyword)
    .flatMap((clause) => clause.types)
    .map((implemented) => resolveAlias(checker, checker.getSymbolAtLocation(implemented.expression)))
    .filter((symbol): symbol is ts.Symbol => !!symbol);
}

function resolveAlias(checker: ts.TypeChecker, symbol: ts.Symbol | undefined): ts.Symbol | undefined {
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

function isThirdParty(symbol: ts.Symbol): boolean {
  const fileName = symbol.declarations?.[0]?.getSourceFile().fileName;

  return !fileName || isThirdPartyFile(fileName);
}

function isThirdPartyFile(fileName: string): boolean {
  return fileName.includes('/node_modules/') || /\/typescript\/lib\/lib\..*\.d\.ts$/.test(fileName);
}
