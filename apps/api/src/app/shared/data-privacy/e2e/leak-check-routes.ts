import { RequestMethod, type Type, type VersioningOptions, VersioningType } from '@nestjs/common';
import { MODULE_PATH, PATH_METADATA, VERSION_METADATA } from '@nestjs/common/constants';
import { ApplicationConfig, HttpAdapterHost, MetadataScanner, ModulesContainer } from '@nestjs/core';
import { PathsExplorer } from '@nestjs/core/router/paths-explorer';
import { RoutePathFactory } from '@nestjs/core/router/route-path-factory';
import { CONTEXT_PATH } from '../../../../config';
import {
  type ControllerRoute,
  EXEMPT_CONTROLLERS,
  findControllerFiles,
  findRedactorFiles,
  scanControllers,
  toRepoPath,
} from '../controller-scan';
import { type CustomerDataReach, createReachWalker } from '../customer-data-reach';
import {
  CUSTOMER_DATA_REPOSITORIES,
  NO_CUSTOMER_DATA_REPOSITORIES,
  REVIEWED_RUNTIME_LOOKUPS,
} from '../customer-data-repositories';

/**
 * The routes the Author leak test calls: every route the running API mounted, with the controller method behind it
 * and what the route check's static scan says about that method.
 */

/** How `bootstrap.ts` versions the URLs: `/v1/...` unless a controller or route names another version. */
const VERSIONING: VersioningOptions = { type: VersioningType.URI, prefix: `${CONTEXT_PATH}v`, defaultVersion: '1' };

export type MountedRoute = {
  /** `GET /v2/subscribers/:subscriberId`, as the router matches it. */
  key: string;
  method: string;
  path: string;
  /** `SubscribersController.getSubscriber`, the name the static scan knows the method by. */
  handler: string;
};

export type LeakCheckRoute = MountedRoute & {
  /** Where the method's code can reach customer data, by the route check's walk; `undefined` when it can't. */
  reach?: CustomerDataReach;
  /** Marked `@SensitiveResource`, so its response goes through a redactor. */
  marked: boolean;
  /** Served by a controller a subscriber calls with their own JWT, where Hide doesn't apply. */
  exempt: boolean;
};

type ServiceLookup = (token: unknown) => unknown;

/**
 * Every route the API mounted, with the controller method that serves it. The router keeps no link from a path back to
 * its method, so the paths are rebuilt from the controllers' metadata as Nest builds them at boot, then compared with
 * what the router holds: `notRebuilt` lists mounted routes no controller method accounts for, `notMounted` the reverse.
 */
export function listMountedRoutes(getService: ServiceLookup): {
  routes: MountedRoute[];
  notRebuilt: string[];
  notMounted: string[];
} {
  const { httpAdapter } = getService(HttpAdapterHost) as HttpAdapterHost;
  const modules = getService(ModulesContainer) as ModulesContainer;
  const normalizePath = (path: string): string => httpAdapter.normalizePath?.(path) ?? path;
  const rebuilt = new Map<string, MountedRoute>();

  for (const module of modules.values()) {
    const modulePath =
      Reflect.getMetadata(MODULE_PATH + modules.applicationId, module.metatype) ??
      Reflect.getMetadata(MODULE_PATH, module.metatype);

    for (const { metatype } of module.controllers.values()) {
      for (const route of rebuildRoutes(metatype as Type, modulePath, normalizePath)) {
        rebuilt.set(route.key, route);
      }
    }
  }

  const mounted = listRouterKeys(httpAdapter.getInstance());

  return {
    routes: [...rebuilt.values()].filter((route) => mounted.has(route.key)),
    notRebuilt: [...mounted].filter((key) => !rebuilt.has(key)),
    notMounted: [...rebuilt.keys()].filter((key) => !mounted.has(key)),
  };
}

const pathFactory = new RoutePathFactory(new ApplicationConfig());
const pathsExplorer = new PathsExplorer(new MetadataScanner());

/** A controller's routes, with the paths Nest's router explorer gives them: version, module, controller, method. */
function rebuildRoutes(
  controller: Type,
  modulePath: string | undefined,
  normalizePath: (path: string) => string
): MountedRoute[] {
  const controllerPaths: string[] = [Reflect.getMetadata(PATH_METADATA, controller)].flat();
  const controllerVersion = Reflect.getMetadata(VERSION_METADATA, controller) ?? VERSIONING.defaultVersion;

  return pathsExplorer.scanForPaths(controller.prototype, controller.prototype).flatMap((definition) => {
    const method = RequestMethod[definition.requestMethod];
    const handler = `${controller.name}.${definition.methodName}`;
    const paths = controllerPaths.flatMap((ctrlPath) =>
      definition.path.flatMap((methodPath) =>
        pathFactory.create(
          {
            ctrlPath,
            methodPath,
            modulePath,
            controllerVersion,
            methodVersion: definition.version,
            versioningOptions: VERSIONING,
          },
          definition.requestMethod
        )
      )
    );

    return paths.map(normalizePath).map((path) => ({ key: `${method} ${path}`, method, path, handler }));
  });
}

type RouterLayer = { route?: { path: string; methods: Record<string, boolean> } };

/** `GET /v1/health-check` for each route layer of the Express router. */
function listRouterKeys(express: { router: { stack: RouterLayer[] } }): Set<string> {
  return new Set(
    express.router.stack.flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map(
            (method) => `${method === '_all' ? 'ALL' : method.toUpperCase()} ${route.path}`
          )
        : []
    )
  );
}

/** What a route the static scan doesn't read counts as reaching, so the test calls it as it would any such route. */
const NOT_SCANNED: CustomerDataReach = { reaches: 'a controller outside the route check’s scan', through: [] };

/**
 * Adds what the route check's static scan says about each route's method. Two controllers can share a class name
 * (`OrganizationController`, `TranslationController`), so a name can match methods in several files: the route then
 * counts as reaching customer data when any of them does, and as marked or exempt only when all of them are. A
 * method the scan didn't find, such as the bridge `@novu/framework` mounts, counts as reaching customer data.
 */
export function classifyRoutes(routes: MountedRoute[]): LeakCheckRoute[] {
  const scan = scanControllers(findControllerFiles(), findRedactorFiles());
  const walker = createReachWalker(scan, {
    customerData: CUSTOMER_DATA_REPOSITORIES,
    noCustomerData: NO_CUSTOMER_DATA_REPOSITORIES,
    reviewedLookups: REVIEWED_RUNTIME_LOOKUPS,
  });
  const scannedByHandler = new Map<string, ControllerRoute[]>();
  for (const route of scan.routes) {
    const handler = `${route.controllerName}.${route.declaration.name.getText()}`;
    scannedByHandler.set(handler, [...(scannedByHandler.get(handler) ?? []), route]);
  }

  return routes.map((route): LeakCheckRoute => {
    const scanned = scannedByHandler.get(route.handler) ?? [];
    if (!scanned.length) {
      return { ...route, reach: NOT_SCANNED, marked: false, exempt: false };
    }

    return {
      ...route,
      reach: scanned.map((method) => walker.reachOf(method)).find(Boolean),
      marked: scanned.every((method) => method.decorators.includes('SensitiveResource')),
      exempt: scanned.every((method) => toRepoPath(method.file) in EXEMPT_CONTROLLERS),
    };
  });
}
