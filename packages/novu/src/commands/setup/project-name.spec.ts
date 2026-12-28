import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveProjectName } from './project-name';

describe('resolveProjectName', () => {
  const created: string[] = [];

  function makeProject(folder: string, packageJson?: string): string {
    const root = mkdtempSync(join(tmpdir(), 'novu-project-name-'));
    created.push(root);
    const directory = join(root, folder);
    mkdirSync(directory);
    if (packageJson !== undefined) {
      writeFileSync(join(directory, 'package.json'), packageJson);
    }

    return directory;
  }

  afterEach(() => {
    for (const root of created.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses the name of package.json, scoped names included', () => {
    expect(resolveProjectName(makeProject('folder', '{"name":"acme-app"}'))).toBe('acme-app');
    expect(resolveProjectName(makeProject('folder', '{"name":"@acme/web"}'))).toBe('@acme/web');
  });

  it('uses the folder name when package.json is missing, unreadable or has no name', () => {
    expect(resolveProjectName(makeProject('my-app'))).toBe('my-app');
    expect(resolveProjectName(makeProject('my-app', 'not json'))).toBe('my-app');
    expect(resolveProjectName(makeProject('my-app', '{"private":true}'))).toBe('my-app');
  });

  it('uses the folder name when the package name is not a plain name', () => {
    expect(resolveProjectName(makeProject('my-app', '{"name":"<b>click here</b>"}'))).toBe('my-app');
  });

  it('gives nothing when neither name is a plain name', () => {
    expect(resolveProjectName(makeProject('my app', '{"name":"has spaces"}'))).toBeUndefined();
  });
});
