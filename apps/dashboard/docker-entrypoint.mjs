// Entrypoint of ./dockerfile, which has no shell. Keep in step with
// docker-entrypoint.sh (./dockerfile.community).
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = realpathSync(fileURLToPath(import.meta.url));
const APP_DIR = path.dirname(SCRIPT_PATH);
const MODULE_SCRIPT_TAG = '<script type="module"';

// Exported so the tests can point the entrypoint at a scratch folder.
export const paths = {
  indexHtml: path.join(APP_DIR, 'dist', 'index.html'),
  notFoundHtml: path.join(APP_DIR, 'dist', '404.html'),
  httpServerInstallDir: '/opt/http-server',
  tlsDirectory: path.join(tmpdir(), 'novu-tls'),
};

export class EntrypointError extends Error {}

function isTruthy(value) {
  return ['true', '1', 'yes'].includes((value ?? '').trim().toLowerCase());
}

export function toJavaScriptString(value) {
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    // Keeps a value from closing the surrounding <script> element.
    .replaceAll('<', '\\x3C');

  return `'${escaped}'`;
}

export function injectRuntimeEnvironment() {
  const entries = Object.entries(process.env)
    .filter(([name]) => name.startsWith('VITE_'))
    .map(([name, value]) => `    ${name}: ${toJavaScriptString(value ?? '')},\n`)
    .join('');

  const environmentScript = `<script>\n  window._env_ = {\n${entries}  };\n</script>\n`;
  const html = readFileSync(paths.indexHtml, 'utf8');
  const position = html.indexOf(MODULE_SCRIPT_TAG);

  if (position === -1) {
    return;
  }

  writeFileSync(paths.indexHtml, `${html.slice(0, position)}${environmentScript}${html.slice(position)}`);
}

function isNonEmptyFile(filePath) {
  try {
    return statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

// Exactly one of <prefix>_BASE64 and <prefix>_FILE: a stale leftover must not win.
function resolveTlsMaterial(prefix, target) {
  const materialBase64 = process.env[`${prefix}_BASE64`] ?? '';
  const materialFile = process.env[`${prefix}_FILE`] ?? '';

  if (materialBase64 && materialFile) {
    throw new EntrypointError(`${prefix}_BASE64 and ${prefix}_FILE are both set. Provide exactly one of them.`);
  }

  if (!materialBase64 && !materialFile) {
    throw new EntrypointError(`NOVU_TLS_ENABLED is true but neither ${prefix}_BASE64 nor ${prefix}_FILE is set.`);
  }

  if (materialFile) {
    if (!isNonEmptyFile(materialFile)) {
      throw new EntrypointError(`${prefix}_FILE (${materialFile}) is missing or empty.`);
    }

    return materialFile;
  }

  // Buffer.from skips invalid characters silently, so the input is checked first.
  const compactBase64 = materialBase64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compactBase64) || compactBase64.length % 4 !== 0) {
    throw new EntrypointError(`${prefix}_BASE64 could not be base64-decoded.`);
  }

  const material = Buffer.from(compactBase64, 'base64');
  if (material.length === 0) {
    throw new EntrypointError(`${prefix}_BASE64 decoded to an empty file.`);
  }

  // Owner-only, because one of these files is the private key.
  writeFileSync(target, material, { mode: 0o600 });

  return target;
}

function withoutProxyArguments(serverArguments) {
  const remaining = [];
  let skipNext = false;

  for (const argument of serverArguments) {
    if (skipNext) {
      skipNext = false;
      continue;
    }

    if (argument === '-P' || argument === '--proxy') {
      skipNext = true;
      continue;
    }

    if (argument.startsWith('--proxy=')) {
      continue;
    }

    remaining.push(argument);
  }

  return remaining;
}

export function configureTls(command) {
  if (process.env.NOVU_DASHBOARD_ENTERPRISE !== 'true' || process.env.NOVU_DASHBOARD_SELF_HOSTED !== 'true') {
    throw new EntrypointError(
      'NOVU_TLS_ENABLED is only supported on enterprise self-hosted dashboard images. Unset it, or use an enterprise self-hosted build.'
    );
  }

  // Client-side routes: 404.html replaces the self-proxy, which cannot speak TLS.
  copyFileSync(paths.indexHtml, paths.notFoundHtml);

  const { tlsDirectory } = paths;
  mkdirSync(tlsDirectory, { recursive: true, mode: 0o700 });

  const certificatePath = resolveTlsMaterial('NOVU_TLS_CERT', path.join(tlsDirectory, 'cert.pem'));
  const keyPath = resolveTlsMaterial('NOVU_TLS_KEY', path.join(tlsDirectory, 'key.pem'));
  // Unused when serving, but the container health probe verifies against it.
  resolveTlsMaterial('NOVU_TLS_CA', path.join(tlsDirectory, 'ca.pem'));

  if (process.env.NOVU_TLS_KEY_PASSPHRASE) {
    process.env.NODE_HTTP_SERVER_SSL_PASSPHRASE = process.env.NOVU_TLS_KEY_PASSPHRASE;
  }

  if (command[0] !== 'http-server') {
    return command;
  }

  return ['http-server', ...withoutProxyArguments(command.slice(1)), '-S', '-C', certificatePath, '-K', keyPath];
}

// In-process, so the server stays PID 1 and receives the container's signals.
export function runHttpServer(serverArguments) {
  const requireFromInstall = createRequire(path.join(paths.httpServerInstallDir, 'package.json'));
  const packageJsonPath = requireFromInstall.resolve('http-server/package.json');
  const { bin } = requireFromInstall(packageJsonPath);
  const binPath = path.join(path.dirname(packageJsonPath), typeof bin === 'string' ? bin : bin['http-server']);

  process.argv = [process.argv[0], binPath, ...serverArguments];
  requireFromInstall(binPath);
}

function runCommand([executable, ...commandArguments]) {
  const child = spawn(executable, commandArguments, { stdio: 'inherit' });

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => child.kill(signal));
  }

  child.on('error', (error) => {
    console.error(`Could not start "${executable}": ${error.message}`);
    process.exit(127);
  });

  child.on('exit', (code, signal) => {
    process.exit(code ?? (signal ? 1 : 0));
  });
}

function main() {
  let command = process.argv.slice(2);

  injectRuntimeEnvironment();

  if (isTruthy(process.env.NOVU_TLS_ENABLED)) {
    command = configureTls(command);
  }

  if (command.length === 0) {
    return;
  }

  if (command[0] === 'http-server') {
    runHttpServer(command.slice(1));

    return;
  }

  runCommand(command);
}

// Not when a test imports this file.
if (process.argv[1] && realpathSync(process.argv[1]) === SCRIPT_PATH) {
  try {
    main();
  } catch (error) {
    if (error instanceof EntrypointError) {
      console.error(error.message);
      process.exit(1);
    }

    throw error;
  }
}
