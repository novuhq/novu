// node --test .github/workflows/scripts/plan-api-e2e.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectE2eDirs, planApiE2e, readWorkspacePackages } from './plan-api-e2e.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const packages = new Map([
  ['@novu/api-service', { dir: 'apps/api', dependencies: ['@novu/dal', 'express'] }],
  ['@novu/worker', { dir: 'apps/worker', dependencies: ['@novu/dal'] }],
  ['@novu/dal', { dir: 'libs/dal', dependencies: ['@novu/shared'] }],
  // Depends back on dal: a cycle must not hang the walk.
  ['@novu/shared', { dir: 'packages/shared', dependencies: ['@novu/dal'] }],
  ['@novu/js', { dir: 'packages/js', dependencies: ['@novu/shared'] }],
  ['@novu/dashboard', { dir: 'apps/dashboard', dependencies: ['@novu/js'] }],
]);

function startNow(files, changedFilesCount = files.length) {
  const prFiles = files.map((file) => (typeof file === 'string' ? { filename: file } : file));

  return planApiE2e({ prFiles, changedFilesCount, packages }).startNow;
}

test('starts for the API, the worker and what they depend on, directly or not', () => {
  assert.equal(startNow(['apps/api/src/main.ts']), true);
  assert.equal(startNow(['apps/worker/src/main.ts']), true);
  assert.equal(startNow(['packages/shared/src/index.ts']), true);
});

test('waits for Nx when only packages the API does not build from change', () => {
  assert.equal(startNow(['apps/dashboard/src/main.tsx', 'packages/js/src/index.ts', 'docs/index.mdx']), false);
});

test('one matching file is enough', () => {
  assert.equal(startNow(['apps/dashboard/src/main.tsx', 'libs/dal/src/index.ts']), true);
});

test('does not match a folder that only shares a prefix', () => {
  assert.equal(startNow(['packages/shared-ui/src/index.ts']), false);
});

test('starts for files outside the project folders', () => {
  for (const file of [
    'pnpm-lock.yaml',
    '.source',
    '.github/workflows/on-pr.yml',
    'docker/local/docker-compose.ci.yml',
  ]) {
    assert.equal(startNow([file]), true, file);
  }
});

test('counts a renamed file by its old path too', () => {
  assert.equal(startNow([{ filename: 'packages/js/src/a.ts', previous_filename: 'packages/shared/src/a.ts' }]), true);
});

test('waits for Nx when the file list is empty, incomplete or possibly cut', () => {
  assert.equal(startNow([]), false);
  assert.equal(startNow(['apps/api/src/main.ts'], 2), false);
  assert.equal(startNow(['apps/api/src/main.ts'], Number('')), false);
  assert.equal(startNow(Array.from({ length: 3000 }, (_, i) => `apps/api/src/${i}.ts`)), false);
});

test('reads the real workspace', () => {
  const dirs = collectE2eDirs(readWorkspacePackages(ROOT));

  for (const dir of ['apps/api', 'apps/worker', 'libs/dal', 'libs/application-generic', 'packages/shared']) {
    assert.ok(dirs.has(dir), dir);
  }
  assert.ok(!dirs.has('apps/dashboard'));
});
