import * as ts from 'typescript';
import { type ControllerRoute, type ControllerScan, getDecoratorNames } from './controller-scan';

/** Repository class names, each with what its records hold. */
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
  /** The repositories on neither list that the routes walked so far reach, sorted. */
  unlistedRepositories(): string[];
};

/** Looks services up at run time, so the walk can't tell what a route reaches through it. */
const RUNTIME_LOOKUPS = new Set(['ModuleRef']);
const REPOSITORY_SUFFIX = 'Repository';

/**
 * Follows a route the way Nest wires it: from each `this.<field>` its method uses, and the controller methods it calls,
 * to that field's class, then through each class's constructor parameters, until a repository. A repository listed as
 * holding customer data makes the route able to reach it; one listed as holding none ends that branch. What the walk
 * can't follow counts as able to reach, so it fails safe: a run-time lookup (`ModuleRef`) outside the reviewed classes,
 * an interface no class implements, an unlisted repository.
 */
export function createReachWalker(scan: ControllerScan, lists: RepositoryLists): ReachWalker {
  const { checker } = scan;
  const unlisted = new Set<string>();
  const classReach = new Map<ts.Symbol, CustomerDataReach | null>();
  let implementations: Map<ts.Symbol, ts.Symbol[]> | undefined;

  /** `owner` is the class or controller the dependency is injected into. */
  const reachOfType = (type: ts.Type, owner: string, visiting: Set<ts.Symbol>): CustomerDataReach | undefined => {
    for (const part of type.isUnion() ? type.types : [type]) {
      const reach = reachOfSymbol(part.aliasSymbol ?? part.getSymbol(), owner, visiting);
      if (reach) {
        return reach;
      }
    }

    return undefined;
  };

  const reachOfSymbol = (
    symbol: ts.Symbol | undefined,
    owner: string,
    visiting: Set<ts.Symbol>
  ): CustomerDataReach | undefined => {
    if (!symbol) {
      return undefined;
    }

    const name = symbol.getName();
    if (RUNTIME_LOOKUPS.has(name)) {
      return owner in lists.reviewedLookups ? undefined : { reaches: name, through: [] };
    }

    if (isThirdParty(symbol) || name in lists.noCustomerData) {
      return undefined;
    }

    if (name in lists.customerData) {
      return { reaches: name, through: [] };
    }

    if (symbol.flags & ts.SymbolFlags.Class) {
      return name.endsWith(REPOSITORY_SUFFIX) ? reachOfUnlistedRepository(name) : reachOfClass(symbol, visiting);
    }

    return symbol.flags & ts.SymbolFlags.Interface ? reachOfInterface(symbol, owner, visiting) : undefined;
  };

  const reachOfUnlistedRepository = (name: string): CustomerDataReach => {
    unlisted.add(name);

    return { reaches: name, through: [] };
  };

  /** An interface reaches what the classes implementing it reach, or counts as reaching when none does. */
  const reachOfInterface = (
    symbol: ts.Symbol,
    owner: string,
    visiting: Set<ts.Symbol>
  ): CustomerDataReach | undefined => {
    implementations ??= findImplementations(scan);
    const classes = implementations.get(symbol) ?? [];
    if (!classes.length) {
      return { reaches: symbol.getName(), through: [] };
    }

    for (const implementation of classes) {
      const reach = reachOfSymbol(implementation, owner, visiting);
      if (reach) {
        return reach;
      }
    }

    return undefined;
  };

  const reachOfClass = (symbol: ts.Symbol, visiting: Set<ts.Symbol>): CustomerDataReach | undefined => {
    const cached = classReach.get(symbol);
    if (cached !== undefined) {
      return cached ?? undefined;
    }

    if (visiting.has(symbol)) {
      return undefined;
    }

    visiting.add(symbol);
    let found: CustomerDataReach | undefined;
    for (const dependency of getDependencyTypes(checker, symbol)) {
      const reach = reachOfType(dependency, symbol.getName(), visiting);
      if (reach) {
        found = { reaches: reach.reaches, through: [symbol.getName(), ...reach.through] };
        break;
      }
    }
    visiting.delete(symbol);
    classReach.set(symbol, found ?? null);

    return found;
  };

  return {
    reachOf(route) {
      const fields = getControllerFields(checker, route.controller);

      for (const field of findUsedFields(route, fields)) {
        const reach = reachOfType(fields.get(field) as ts.Type, route.controllerName, new Set());
        if (reach) {
          return reach;
        }
      }

      return undefined;
    },

    unlistedRepositories() {
      return [...unlisted].sort();
    },
  };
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
  const ownFiles = scan.program
    .getSourceFiles()
    .filter((file) => !scan.program.isSourceFileDefaultLibrary(file) && !isThirdPartyFile(file.fileName));

  for (const statement of ownFiles.flatMap((file) => file.statements)) {
    const classSymbol =
      ts.isClassDeclaration(statement) && statement.name && scan.checker.getSymbolAtLocation(statement.name);
    if (!classSymbol) {
      continue;
    }

    for (const implemented of getImplementedInterfaces(scan.checker, statement as ts.ClassDeclaration)) {
      implementations.set(implemented, [...(implementations.get(implemented) ?? []), classSymbol]);
    }
  }

  return implementations;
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
