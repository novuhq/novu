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
  const exists = fs.existsSync(envPath);
  const lines = exists ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];
  const lineIndex = lines.findIndex((line) => SECRET_KEY_LINE.test(line));
  const current = lineIndex === -1 ? undefined : unquote(lines[lineIndex].match(SECRET_KEY_LINE)?.[1] ?? '');
  const gitIgnored = () => (input.isGitIgnored ?? isGitIgnored)(envPath);

  if (current === input.secretKey) {
    return { status: 'unchanged', file, created: false, gitIgnored: gitIgnored() };
  }
  if (current && !input.force) {
    return { status: 'conflict', file, created: false };
  }

  const entry = `${SECRET_KEY_NAME}=${input.secretKey}`;
  // The file ends with one line break, whatever it ended with before.
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  if (lineIndex === -1) {
    lines.push(entry);
  } else {
    lines[lineIndex] = entry;
  }
  // A new file is readable by its owner only. An existing file keeps the mode it has.
  fs.writeFileSync(envPath, `${lines.join('\n')}\n`, { mode: 0o600 });

  return { status: current ? 'replaced' : 'written', file, created: !exists, gitIgnored: gitIgnored() };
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
  } catch {
    return [`Could not write ${SECRET_KEY_NAME} to the app's env file. Run \`npx novu setup env\` to try again.`];
  }
}

function resolveEnvPath(projectDir: string, file: string | undefined): string {
  const chosen = file?.trim();
  if (chosen) {
    const envPath = path.resolve(projectDir, chosen);
    if (path.relative(projectDir, envPath).startsWith('..') || path.isAbsolute(path.relative(projectDir, envPath))) {
      throw new SetupError('--file must be a file inside the project, for example `.env.local`.');
    }
    if (fs.existsSync(envPath) && !fs.statSync(envPath).isFile()) {
      throw new SetupError(`${chosen} is not a file.`);
    }

    return envPath;
  }

  const existing = ENV_FILE_NAMES.map((name) => path.join(projectDir, name)).find((envPath) => fs.existsSync(envPath));
  if (existing) {
    return existing;
  }

  // Next.js keeps local secrets in `.env.local`. Most other servers load `.env` only.
  return path.join(projectDir, usesNext(projectDir) ? '.env.local' : '.env');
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

function unquote(value: string): string {
  const trimmed = value.trim();
  const quote = trimmed[0];
  if ((quote === '"' || quote === "'") && trimmed.length >= 2 && trimmed.endsWith(quote)) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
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
