import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupApi } from './api';
import { runWriteEnv, type WriteEnvDeps, writeEnvAtSignIn } from './env';
import { SetupError } from './setup';

const SECRET_KEY = 'nv-test-secret-key-1234';

let projectDir: string;

beforeEach(() => {
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novu-setup-env-'));
});

afterEach(() => {
  fs.rmSync(projectDir, { recursive: true, force: true });
});

function makeDeps(overrides: Partial<WriteEnvDeps> = {}, environmentType = 'dev') {
  const lines: string[] = [];
  const api = {
    getEnvironment: vi.fn(async () => ({
      id: 'env_1',
      name: environmentType === 'dev' ? 'Development' : 'Production',
      type: environmentType,
      organizationId: 'org_1',
      applicationIdentifier: 'app_abc',
    })),
  } as unknown as SetupApi;

  const deps: WriteEnvDeps = {
    api,
    print: (line) => lines.push(line),
    secretKey: SECRET_KEY,
    projectDir,
    isGitIgnored: () => true,
    ...overrides,
  };

  return { deps, lines };
}

function read(name: string): string {
  return fs.readFileSync(path.join(projectDir, name), 'utf8');
}

function write(name: string, contents: string): void {
  fs.writeFileSync(path.join(projectDir, name), contents);
}

describe('novu setup env', () => {
  it('creates .env with the key when the project has no env file', async () => {
    const { deps, lines } = makeDeps();

    await runWriteEnv({}, deps);

    expect(read('.env')).toBe(`NOVU_SECRET_KEY=${SECRET_KEY}\n`);
    expect(lines[0]).toBe('Wrote NOVU_SECRET_KEY to .env (new file).');
  });

  it('creates .env.local in a Next.js project', async () => {
    write('package.json', JSON.stringify({ dependencies: { next: '15.0.0' } }));
    const { deps } = makeDeps();

    await runWriteEnv({}, deps);

    expect(read('.env.local')).toBe(`NOVU_SECRET_KEY=${SECRET_KEY}\n`);
    expect(fs.existsSync(path.join(projectDir, '.env'))).toBe(false);
  });

  it('adds the key to an existing env file and keeps what is there', async () => {
    write('.env.local', '# database\nDATABASE_URL="postgres://localhost/app"\n\n');
    write('.env', 'OTHER=1\n');
    const { deps, lines } = makeDeps();

    await runWriteEnv({}, deps);

    expect(read('.env.local')).toBe(
      `# database\nDATABASE_URL="postgres://localhost/app"\nNOVU_SECRET_KEY=${SECRET_KEY}\n`
    );
    expect(read('.env')).toBe('OTHER=1\n');
    expect(lines[0]).toBe('Wrote NOVU_SECRET_KEY to .env.local.');
  });

  it('never prints the key', async () => {
    write('.env', 'NOVU_SECRET_KEY=nv-another-key\n');
    const { deps, lines } = makeDeps();

    await runWriteEnv({ force: true }, deps);
    await runWriteEnv({}, deps);

    expect(lines.join('\n')).not.toContain(SECRET_KEY);
    expect(lines.join('\n')).not.toContain('nv-another-key');
  });

  it('changes nothing when the file already has this key', async () => {
    write('.env', `A=1\nNOVU_SECRET_KEY="${SECRET_KEY}"\n`);
    const { deps, lines } = makeDeps();

    await runWriteEnv({}, deps);

    expect(read('.env')).toBe(`A=1\nNOVU_SECRET_KEY="${SECRET_KEY}"\n`);
    expect(lines[0]).toBe('.env already has NOVU_SECRET_KEY for this environment. Nothing changed.');
  });

  it('refuses to replace a different key without --force', async () => {
    write('.env', 'NOVU_SECRET_KEY=nv-another-key\n');
    const { deps } = makeDeps();

    await expect(runWriteEnv({}, deps)).rejects.toThrow(SetupError);
    await expect(runWriteEnv({}, deps)).rejects.toThrow('npx novu setup env --force');
    expect(read('.env')).toBe('NOVU_SECRET_KEY=nv-another-key\n');
  });

  it('replaces a different key in place with --force', async () => {
    write('.env', 'A=1\nexport NOVU_SECRET_KEY=nv-another-key\nB=2\n');
    const { deps, lines } = makeDeps();

    await runWriteEnv({ force: true }, deps);

    expect(read('.env')).toBe(`A=1\nNOVU_SECRET_KEY=${SECRET_KEY}\nB=2\n`);
    expect(lines[0]).toBe('Replaced NOVU_SECRET_KEY in .env.');
  });

  it('fills an empty NOVU_SECRET_KEY line', async () => {
    write('.env', 'NOVU_SECRET_KEY=\n');
    const { deps } = makeDeps();

    await runWriteEnv({}, deps);

    expect(read('.env')).toBe(`NOVU_SECRET_KEY=${SECRET_KEY}\n`);
  });

  it('fills an empty line that has a comment', async () => {
    write('.env', 'NOVU_SECRET_KEY= # from the Novu dashboard\n');
    const { deps } = makeDeps();

    await runWriteEnv({}, deps);

    expect(read('.env')).toBe(`NOVU_SECRET_KEY=${SECRET_KEY}\n`);
  });

  it('sees the same key when the line has a comment', async () => {
    write('.env', `NOVU_SECRET_KEY=${SECRET_KEY} # local\n`);
    const { deps, lines } = makeDeps();

    await runWriteEnv({}, deps);

    expect(read('.env')).toBe(`NOVU_SECRET_KEY=${SECRET_KEY} # local\n`);
    expect(lines[0]).toBe('.env already has NOVU_SECRET_KEY for this environment. Nothing changed.');
  });

  it('goes by the last assignment, the one an app reads', async () => {
    write('.env', 'NOVU_SECRET_KEY=\nA=1\nNOVU_SECRET_KEY=nv-another-key\n');
    const { deps } = makeDeps();

    await expect(runWriteEnv({}, deps)).rejects.toThrow('already has a different NOVU_SECRET_KEY');
    expect(read('.env')).toBe('NOVU_SECRET_KEY=\nA=1\nNOVU_SECRET_KEY=nv-another-key\n');
  });

  it('leaves one assignment when it replaces the key', async () => {
    write('.env', 'NOVU_SECRET_KEY=nv-first-key\nA=1\nNOVU_SECRET_KEY=nv-another-key\nB=2\n');
    const { deps } = makeDeps();

    await runWriteEnv({ force: true }, deps);

    expect(read('.env')).toBe(`A=1\nNOVU_SECRET_KEY=${SECRET_KEY}\nB=2\n`);
  });

  it('does not write through a symbolic link', async () => {
    const outside = path.join(os.tmpdir(), `novu-setup-env-target-${process.pid}`);
    fs.writeFileSync(outside, 'SHARED=1\n');
    fs.symlinkSync(outside, path.join(projectDir, '.env'));
    const { deps } = makeDeps();

    try {
      await expect(runWriteEnv({}, deps)).rejects.toThrow('.env is a symbolic link');
      await expect(runWriteEnv({ file: '.env' }, deps)).rejects.toThrow('.env is a symbolic link');
      expect(fs.readFileSync(outside, 'utf8')).toBe('SHARED=1\n');
    } finally {
      fs.rmSync(outside, { force: true });
    }
  });

  it('does not write through a symbolic link that leads nowhere', async () => {
    const missing = path.join(os.tmpdir(), `novu-setup-env-missing-${process.pid}`);
    fs.symlinkSync(missing, path.join(projectDir, '.env.local'));
    const { deps } = makeDeps();

    await expect(runWriteEnv({}, deps)).rejects.toThrow('.env.local is a symbolic link');
    expect(fs.existsSync(missing)).toBe(false);
  });

  it('writes the file --file names', async () => {
    const { deps, lines } = makeDeps();

    await runWriteEnv({ file: '.env.development.local' }, deps);

    expect(read('.env.development.local')).toBe(`NOVU_SECRET_KEY=${SECRET_KEY}\n`);
    expect(lines[0]).toBe('Wrote NOVU_SECRET_KEY to .env.development.local (new file).');
  });

  it('refuses a --file outside the project', async () => {
    const { deps } = makeDeps();

    await expect(runWriteEnv({ file: '../.env' }, deps)).rejects.toThrow('--file must be a file inside the project');
  });

  it('warns when git does not ignore the file', async () => {
    const { deps, lines } = makeDeps({ isGitIgnored: () => false });

    await runWriteEnv({}, deps);

    expect(lines).toContain('Warning: git does not ignore .env. Add it to .gitignore before anything is committed.');
  });

  it.skipIf(process.platform === 'win32')(
    'warns when other users can read an existing file, and keeps its access',
    async () => {
      write('.env', 'A=1\n');
      fs.chmodSync(path.join(projectDir, '.env'), 0o644);
      const { deps, lines } = makeDeps();

      await runWriteEnv({}, deps);

      expect(fs.statSync(path.join(projectDir, '.env')).mode & 0o777).toBe(0o644);
      expect(lines).toContain(
        'Warning: other users of this computer can read .env. To make it private, run `chmod 600 .env`.'
      );
    }
  );

  it.skipIf(process.platform === 'win32')('makes a new file private and does not warn about it', async () => {
    const { deps, lines } = makeDeps();

    await runWriteEnv({}, deps);

    expect(fs.statSync(path.join(projectDir, '.env')).mode & 0o777).toBe(0o600);
    expect(lines.some((line) => line.includes('other users'))).toBe(false);
  });

  it('does not warn when the folder is not in a git repository', async () => {
    const { deps, lines } = makeDeps({ isGitIgnored: () => undefined });

    await runWriteEnv({}, deps);

    expect(lines.some((line) => line.startsWith('Warning'))).toBe(false);
  });

  it('writes nothing with a key of another environment', async () => {
    const { deps } = makeDeps({}, 'prod');

    await expect(runWriteEnv({}, deps)).rejects.toThrow('Setup commands work on Development only');
    expect(fs.readdirSync(projectDir)).toEqual([]);
  });
});

describe('novu init --onboarding env file', () => {
  const input = () => ({ secretKey: SECRET_KEY, projectDir, isGitIgnored: () => true });

  it('writes the key in an app folder', () => {
    write('package.json', JSON.stringify({ dependencies: { next: '15.0.0' } }));

    const lines = writeEnvAtSignIn(input());

    expect(read('.env.local')).toBe(`NOVU_SECRET_KEY=${SECRET_KEY}\n`);
    expect(lines[0]).toBe('Wrote NOVU_SECRET_KEY to .env.local (new file).');
    expect(lines.join('\n')).not.toContain(SECRET_KEY);
  });

  it('writes nothing in a folder with no package.json', () => {
    const lines = writeEnvAtSignIn(input());

    expect(fs.readdirSync(projectDir)).toEqual([]);
    expect(lines).toEqual([
      "This folder has no package.json, so NOVU_SECRET_KEY was not written. Run `npx novu setup env` in the app's folder.",
    ]);
  });

  it('leaves a different key as it is and says how to replace it', () => {
    write('package.json', '{}');
    write('.env', 'NOVU_SECRET_KEY=nv-another-key\n');

    const lines = writeEnvAtSignIn(input());

    expect(read('.env')).toBe('NOVU_SECRET_KEY=nv-another-key\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('npx novu setup env --force');
    expect(lines[0]).not.toContain('nv-another-key');
  });

  it('does not write through a symbolic link, and says why', () => {
    write('package.json', '{}');
    write('real.env', 'SHARED=1\n');
    fs.symlinkSync(path.join(projectDir, 'real.env'), path.join(projectDir, '.env'));

    const lines = writeEnvAtSignIn(input());

    expect(read('real.env')).toBe('SHARED=1\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('.env is a symbolic link');
  });

  it('does not fail the sign-in when the file cannot be written', () => {
    write('package.json', '{}');
    fs.mkdirSync(path.join(projectDir, '.env'));

    const lines = writeEnvAtSignIn(input());

    expect(lines).toEqual([
      "Could not write NOVU_SECRET_KEY to the app's env file. Run `npx novu setup env` to try again.",
    ]);
  });
});
