// Decides, without installing anything, whether a PR surely needs the API E2E suite, so the shards can start before
// `nx affected` answers in the get-affected job of on-pr.yml.
//
// It only ever answers "start now" or "don't know". On "don't know" the suite waits for Nx, which decides as usual.
// So a wrong answer here costs time, but can't skip tests.
//
// Usage: node plan-api-e2e.mjs <pr-files.json> <changed-files-count>
//   pr-files.json: the array GitHub's "list pull request files" endpoint returns, all pages merged.
//   Writes `start-now=true|false` to $GITHUB_OUTPUT.
//
// Tests: node --test .github/workflows/scripts/plan-api-e2e.test.mjs

import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The E2E job builds and runs these two.
const ENTRY_PACKAGES = ['@novu/api-service', '@novu/worker'];
const PACKAGE_PARENTS = ['apps', 'libs', 'packages', 'enterprise/packages', 'enterprise/workers'];
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
// Keep in sync with the `known` pattern of the "Classify changed files" step in on-pr.yml: a file outside these
// folders (lockfile, .source, CI, docker...) always runs the suite.
const PROJECT_FOLDERS = /^(apps|libs|packages|enterprise|playground|docs|agent-inbox-docs|\.agents|\.cursor)\//;
// GitHub lists at most 3000 files and doesn't say when it cut the list.
const MAX_LISTED_FILES = 3000;

export function readWorkspacePackages(root) {
  const packages = new Map();

  for (const parent of PACKAGE_PARENTS) {
    const parentPath = path.join(root, parent);
    if (!existsSync(parentPath)) continue;

    for (const entry of readdirSync(parentPath)) {
      const manifestPath = path.join(parentPath, entry, 'package.json');
      if (!existsSync(manifestPath)) continue;

      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      packages.set(manifest.name, {
        dir: `${parent}/${entry}`,
        dependencies: DEPENDENCY_FIELDS.flatMap((field) => Object.keys(manifest[field] ?? {})),
      });
    }
  }

  return packages;
}

/** Folders of the entry packages and of every workspace package they depend on, directly or not. */
export function collectE2eDirs(packages) {
  const visited = new Set();
  const queue = [...ENTRY_PACKAGES];

  while (queue.length > 0) {
    const name = queue.pop();
    const workspacePackage = packages.get(name);
    if (!workspacePackage || visited.has(name)) continue;

    visited.add(name);
    queue.push(...workspacePackage.dependencies);
  }

  return new Set([...visited].map((name) => packages.get(name).dir));
}

export function planApiE2e({ prFiles, changedFilesCount, packages }) {
  if (prFiles.length === 0 || prFiles.length >= MAX_LISTED_FILES || prFiles.length !== changedFilesCount) {
    return { startNow: false, reason: `listed ${prFiles.length} of ${changedFilesCount} changed files` };
  }

  const e2eDirs = [...collectE2eDirs(packages)];
  // A renamed file counts by both paths.
  const paths = prFiles.flatMap((file) => [file.filename, file.previous_filename]).filter(Boolean);

  for (const file of paths) {
    if (!PROJECT_FOLDERS.test(file)) {
      return { startNow: true, reason: `${file} is outside the project folders` };
    }

    const dir = e2eDirs.find((e2eDir) => file.startsWith(`${e2eDir}/`));
    if (dir) {
      return { startNow: true, reason: `${file} is in ${dir}, which the API or the worker builds from` };
    }
  }

  return { startNow: false, reason: 'no changed file is in a package the API or the worker builds from' };
}

function main() {
  const [prFilesPath, changedFilesCount] = process.argv.slice(2);
  const plan = planApiE2e({
    prFiles: JSON.parse(readFileSync(prFilesPath, 'utf8')),
    changedFilesCount: Number(changedFilesCount),
    packages: readWorkspacePackages(process.cwd()),
  });

  // JSON.stringify keeps a file name with a line break on one line, so it can't print a workflow command.
  console.log(`${plan.startNow ? 'Start API E2E now' : 'Wait for Nx'}: ${JSON.stringify(plan.reason)}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `start-now=${plan.startNow}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
