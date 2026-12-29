import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { developmentEnvironment, type SetupCommandDeps } from './commands';
import { SetupError } from './setup';

const SECRET_KEY_NAME = 'NOVU_SECRET_KEY';
/** The files an app reads its local environment from, in the order they are looked for. */
const ENV_FILE_NAMES = ['.env.local', '.env'] as const;
const SECRET_KEY_LINE = /^\s*(?:export\s+)?NOVU_SECRET_KEY\s*=\s*(.*)$/;

export type WriteEnvOptions = {
  /** The env file to write, relative to the project. Default: the one the project already has. */
  file?: string;
  /** Replace a different `NOVU_SECRET_KEY` the file already has. */
  force?: boolean;
};

export type WriteEnvDeps = SetupCommandDeps & {
  /** Written to the file and nowhere else: it never goes through `print`. */
  secretKey: string;
  /** The app's folder, where its env file is. */
  projectDir: string;
  /** Whether git ignores the file. Gives nothing when the folder is not in a git repository or git can't say. */
  isGitIgnored?: (filePath: string) => boolean | undefined;
};

/** What happened to the env file. `conflict` means it has another key and was left as it was. */
export type WriteEnvResult = {
  status: 'written' | 'replaced' | 'unchanged' | 'conflict';
  /** The file, relative to the project. */
  file: string;
  created: boolean;
  /** Whether git ignores the file. Nothing when the folder is not in a git repository or git can't say. */
  gitIgnored?: boolean;
  /** Whether other users of this computer can read the file. An existing file keeps the access it had. */
  readableByOthers?: boolean;
};

export type WriteSecretKeyInput = WriteEnvOptions & {
  secretKey: string;
  projectDir: string;
  isGitIgnored?: (filePath: string) => boolean | undefined;
};

/** Puts `NOVU_SECRET_KEY` in the project's env file and keeps every other line of it. */
export function writeSecretKey(input: WriteSecretKeyInput): WriteEnvResult {
  const projectDir = path.resolve(input.projectDir);
  const envPath = resolveEnvPath(projectDir, input.file);
  const file = path.relative(projectDir, envPath);
  // A link could lead outside the project, to a file that is shared or public. The key goes to a real file only.
  if (pathExists(envPath) && fs.lstatSync(envPath).isSymbolicLink()) {
    throw new SetupError(
      `${file} is a symbolic link, so ${SECRET_KEY_NAME} was not written. Pass a real file with \`npx novu setup env --file <path>\`.`
    );
  }
  const exists = fs.existsSync(envPath);
  const lines = exists ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];
  // An app reads the last assignment of a name, so that one is the key the file has now.
  const assigned = lines.flatMap((line, index) => (SECRET_KEY_LINE.test(line) ? [index] : []));
  const lastIndex = assigned[assigned.length - 1];
  const current = lastIndex === undefined ? undefined : envValue(lines[lastIndex].match(SECRET_KEY_LINE)?.[1] ?? '');
  const gitIgnored = () => (input.isGitIgnored ?? isGitIgnored)(envPath);

  if (current === input.secretKey) {
    return {
      status: 'unchanged',
      file,
      created: false,
      gitIgnored: gitIgnored(),
      readableByOthers: readableByOthers(envPath),
    };
  }
  if (current && !input.force) {
    return { status: 'conflict', file, created: false };
  }

  const entry = `${SECRET_KEY_NAME}=${input.secretKey}`;
  // The file ends with one line break, whatever it ended with before.
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  if (lastIndex === undefined) {
    lines.push(entry);
  } else {
    lines[lastIndex] = entry;
  }
  // An earlier assignment of the name has no effect and would show a key that is not in use.
  const kept = lines.filter((_, index) => index === lastIndex || !assigned.includes(index));
  // A new file is readable by its owner only. An existing file keeps the mode it has.
  fs.writeFileSync(envPath, `${kept.join('\n')}\n`, { mode: 0o600 });

  return {
    status: current ? 'replaced' : 'written',
    file,
    created: !exists,
    gitIgnored: gitIgnored(),
    readableByOthers: readableByOthers(envPath),
  };
}

/** What to tell the agent about a file that now has the key. Never the key itself. */
function writtenLines(result: WriteEnvResult): string[] {
  const lines: string[] = [];
  if (result.status === 'unchanged') {
    lines.push(`${result.file} already has ${SECRET_KEY_NAME} for this environment. Nothing changed.`);
  } else if (result.status === 'replaced') {
    lines.push(`Replaced ${SECRET_KEY_NAME} in ${result.file}.`);
  } else {
    lines.push(`Wrote ${SECRET_KEY_NAME} to ${result.file}${result.created ? ' (new file)' : ''}.`);
  }

  if (result.gitIgnored === false) {
    lines.push(`Warning: git does not ignore ${result.file}. Add it to .gitignore before anything is committed.`);
  }
  if (result.readableByOthers) {
    lines.push(
      `Warning: other users of this computer can read ${result.file}. To make it private, run \`chmod 600 ${result.file}\`.`
    );
  }
  lines.push(
    `The app's server code reads it as \`process.env.${SECRET_KEY_NAME}\`. Do not print the key, and never give it to client code.`,
    `This covers local development. Tell the user to set ${SECRET_KEY_NAME} at their hosting provider before they deploy.`
  );

  return lines;
}

/**
 * `novu setup env`: puts the secret key of the sign-in into the app's env file, so the app's server code can
 * trigger workflows and nobody has to copy the key by hand. It says which file it wrote, never the key.
 */
export async function runWriteEnv(options: WriteEnvOptions, deps: WriteEnvDeps): Promise<void> {
  await developmentEnvironment(deps.api);

  const result = writeSecretKey({
    ...options,
    secretKey: deps.secretKey,
    projectDir: deps.projectDir,
    isGitIgnored: deps.isGitIgnored,
  });
  if (result.status === 'conflict') {
    throw new SetupError(
      `${result.file} already has a different ${SECRET_KEY_NAME}. Ask the user whether to replace it, then run \`npx novu setup env --force\`.`
    );
  }

  for (const line of writtenLines(result)) {
    deps.print(line);
  }
}

/**
 * What `novu init --onboarding` does with the key it just got: it writes the key to the env file of the app it
 * runs in and gives the lines to print. It never fails the sign-in: when it can't write, it says how to do it later.
 */
export function writeEnvAtSignIn(input: Omit<WriteSecretKeyInput, 'file' | 'force'>): string[] {
  if (!fs.existsSync(path.join(input.projectDir, 'package.json'))) {
    return [
      `This folder has no package.json, so ${SECRET_KEY_NAME} was not written. Run \`npx novu setup env\` in the app's folder.`,
    ];
  }

  try {
    const result = writeSecretKey(input);
    if (result.status === 'conflict') {
      return [
        `${result.file} already has a different ${SECRET_KEY_NAME}, so it was left as it is. Ask the user whether to replace it, then run \`npx novu setup env --force\`.`,
      ];
    }

    return writtenLines(result);
  } catch (error) {
    if (error instanceof SetupError) {
      return [error.message];
    }

    return [`Could not write ${SECRET_KEY_NAME} to the app's env file. Run \`npx novu setup env\` to try again.`];
  }
}

function resolveEnvPath(projectDir: string, file: string | undefined): string {
  const chosen = file?.trim();
  if (chosen) {
    const envPath = path.resolve(projectDir, chosen);
    if (!isInside(projectDir, envPath)) {
      throw new SetupError('--file must be a file inside the project, for example `.env.local`.');
    }
    if (envPath === projectDir) {
      throw new SetupError(`${chosen} is not a file.`);
    }
    assertRealFolderInside(projectDir, envPath, chosen);
    if (fs.existsSync(envPath) && !fs.statSync(envPath).isFile()) {
      throw new SetupError(`${chosen} is not a file.`);
    }

    return envPath;
  }

  const existing = ENV_FILE_NAMES.map((name) => path.join(projectDir, name)).find(pathExists);
  if (existing) {
    return existing;
  }

  // Next.js keeps local secrets in `.env.local`. Most other servers load `.env` only.
  return path.join(projectDir, usesNext(projectDir) ? '.env.local' : '.env');
}

/**
 * A folder on the way to the file can be a link that leads outside the project. Both sides are resolved, because the
 * project itself can be reached through a link.
 */
function assertRealFolderInside(projectDir: string, envPath: string, chosen: string): void {
  const folder = path.dirname(envPath);
  if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw new SetupError(
      `The folder of ${chosen} does not exist, so ${SECRET_KEY_NAME} was not written. Create the folder first, or pass another file with \`npx novu setup env --file <path>\`.`
    );
  }
  if (!isInside(fs.realpathSync(projectDir), fs.realpathSync(folder))) {
    throw new SetupError(
      `${chosen} leads outside the project through a symbolic link, so ${SECRET_KEY_NAME} was not written. Pass a file inside the project with \`npx novu setup env --file <path>\`.`
    );
  }
}

function isInside(parentDir: string, target: string): boolean {
  const relative = path.relative(parentDir, target);

  // A name inside the folder can itself start with two dots, such as `..data`.
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function usesNext(projectDir: string): boolean {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    return Boolean(pkg.dependencies?.next || pkg.devDependencies?.next);
  } catch {
    return false;
  }
}

/**
 * The CLI does not change the access of a file that was there: the app, or a container that runs it, may read the
 * file as another user. It says so instead. Windows has no such bits.
 */
function readableByOthers(filePath: string): boolean {
  if (process.platform === 'win32') {
    return false;
  }

  return (fs.statSync(filePath).mode & 0o044) !== 0;
}

/** Whether something is at the path, a link that leads nowhere included. */
function pathExists(filePath: string): boolean {
  return fs.lstatSync(filePath, { throwIfNoEntry: false }) !== undefined;
}

/** The value an app reads from the right side of an assignment: without its quotes, and without a `#` comment. */
function envValue(raw: string): string {
  const trimmed = raw.trim();
  const quote = trimmed[0];
  if (quote === '"' || quote === "'" || quote === '`') {
    const end = trimmed.indexOf(quote, 1);
    if (end !== -1) {
      return trimmed.slice(1, end);
    }
  }

  // Without quotes, a `#` after a space, or at the start, begins a comment.
  return trimmed.replace(/(^|\s)#.*$/, '').trim();
}

/** `git check-ignore` exits 0 for an ignored path and 1 for one that is not. Anything else means git can't say. */
function isGitIgnored(filePath: string): boolean | undefined {
  try {
    const result = spawnSync('git', ['check-ignore', '-q', '--', filePath], {
      cwd: path.dirname(filePath),
      stdio: 'ignore',
    });
    if (result.status === 0) {
      return true;
    }

    return result.status === 1 ? false : undefined;
  } catch {
    return undefined;
  }
}
