// Run with: node --test apps/dashboard/docker-entrypoint.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  configureTls,
  EntrypointError,
  injectRuntimeEnvironment,
  paths,
  runHttpServer,
  toJavaScriptString,
} from './docker-entrypoint.mjs';

const ENTRYPOINT = fileURLToPath(new URL('./docker-entrypoint.mjs', import.meta.url));
const INDEX_HTML = '<html><head><script type="module" src="/assets/app.js"></script></head></html>';
const PEM = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n';
const PEM_BASE64 = Buffer.from(PEM).toString('base64');
const SERVER_COMMAND = ['http-server', 'dist', '-p', '4000', '-d', 'false', '--proxy', 'http://localhost:4000?'];

const originalEnvironment = { ...process.env };
const originalPaths = { ...paths };
const originalArgv = [...process.argv];
let scratch;

beforeEach(() => {
  scratch = mkdtempSync(path.join(tmpdir(), 'dashboard-entrypoint-'));
  mkdirSync(path.join(scratch, 'dist'));
  writeFileSync(path.join(scratch, 'dist', 'index.html'), INDEX_HTML);

  Object.assign(paths, {
    indexHtml: path.join(scratch, 'dist', 'index.html'),
    notFoundHtml: path.join(scratch, 'dist', '404.html'),
    httpServerInstallDir: path.join(scratch, 'http-server'),
    tlsDirectory: path.join(scratch, 'tls'),
  });

  for (const name of Object.keys(process.env)) {
    if (name.startsWith('VITE_') || name.startsWith('NOVU_')) {
      delete process.env[name];
    }
  }
});

afterEach(() => {
  process.env = { ...originalEnvironment };
  process.argv = [...originalArgv];
  Object.assign(paths, originalPaths);
  rmSync(scratch, { recursive: true, force: true });
});

function enableEnterpriseTls() {
  Object.assign(process.env, {
    NOVU_DASHBOARD_ENTERPRISE: 'true',
    NOVU_DASHBOARD_SELF_HOSTED: 'true',
    NOVU_TLS_CERT_BASE64: PEM_BASE64,
    NOVU_TLS_KEY_BASE64: PEM_BASE64,
    NOVU_TLS_CA_BASE64: PEM_BASE64,
  });
}

describe('runtime environment injection', () => {
  it('escapes values so they cannot leave the string or the script element', () => {
    assert.equal(toJavaScriptString(`a'b\\c\nd</script>`), `'a\\'b\\\\c\\nd\\x3C/script>'`);
  });

  it('exposes only VITE_ variables, ahead of the module script', () => {
    process.env.VITE_API_HOSTNAME = "https://api.example.com/'</script>";
    process.env.NOVU_TLS_KEY_PASSPHRASE = 'not for the browser';

    injectRuntimeEnvironment();

    const html = readFileSync(paths.indexHtml, 'utf8');
    assert.ok(html.indexOf('window._env_') < html.indexOf('<script type="module"'));
    assert.match(html, /VITE_API_HOSTNAME: 'https:\/\/api\.example\.com\/\\'\\x3C\/script>',/);
    assert.doesNotMatch(html, /NOVU_TLS_KEY_PASSPHRASE|not for the browser/);
  });

  it('leaves a page without a module script alone', () => {
    writeFileSync(paths.indexHtml, '<html></html>');

    injectRuntimeEnvironment();

    assert.equal(readFileSync(paths.indexHtml, 'utf8'), '<html></html>');
  });
});

describe('TLS configuration', () => {
  it('is refused on an image that is not an enterprise self-hosted build', () => {
    enableEnterpriseTls();
    process.env.NOVU_DASHBOARD_ENTERPRISE = 'false';

    assert.throws(() => configureTls(SERVER_COMMAND), EntrypointError);
    assert.equal(existsSync(paths.tlsDirectory), false);
  });

  it('is refused when a piece of material is missing', () => {
    enableEnterpriseTls();
    delete process.env.NOVU_TLS_KEY_BASE64;

    assert.throws(() => configureTls(SERVER_COMMAND), /neither NOVU_TLS_KEY_BASE64 nor NOVU_TLS_KEY_FILE is set/);
  });

  it('is refused when both sources of one piece are set', () => {
    enableEnterpriseTls();
    process.env.NOVU_TLS_CERT_FILE = paths.indexHtml;

    assert.throws(() => configureTls(SERVER_COMMAND), /NOVU_TLS_CERT_BASE64 and NOVU_TLS_CERT_FILE are both set/);
  });

  it('is refused for material that is not base64, or a file that is missing', () => {
    enableEnterpriseTls();
    process.env.NOVU_TLS_CERT_BASE64 = 'not*base64';
    assert.throws(() => configureTls(SERVER_COMMAND), /NOVU_TLS_CERT_BASE64 could not be base64-decoded/);

    delete process.env.NOVU_TLS_CERT_BASE64;
    process.env.NOVU_TLS_CERT_FILE = path.join(scratch, 'missing.pem');
    assert.throws(() => configureTls(SERVER_COMMAND), /NOVU_TLS_CERT_FILE .* is missing or empty/);
  });

  it('serves over TLS without the self-proxy, from owner-only key files', () => {
    enableEnterpriseTls();

    const command = configureTls(SERVER_COMMAND);
    const certificatePath = path.join(paths.tlsDirectory, 'cert.pem');
    const keyPath = path.join(paths.tlsDirectory, 'key.pem');

    assert.deepEqual(command, [
      'http-server',
      'dist',
      '-p',
      '4000',
      '-d',
      'false',
      '-S',
      '-C',
      certificatePath,
      '-K',
      keyPath,
    ]);
    assert.equal(readFileSync(keyPath, 'utf8'), PEM);
    assert.equal(statSync(keyPath).mode & 0o777, 0o600);
    assert.equal(readFileSync(paths.notFoundHtml, 'utf8'), INDEX_HTML);
  });

  it('uses mounted files in place, and leaves another command untouched', () => {
    enableEnterpriseTls();
    const mounted = path.join(scratch, 'mounted.pem');
    writeFileSync(mounted, PEM);
    delete process.env.NOVU_TLS_CERT_BASE64;
    process.env.NOVU_TLS_CERT_FILE = mounted;

    assert.deepEqual(configureTls(['http-server', '-P', 'http://localhost:4000?']).slice(-4), [
      '-C',
      mounted,
      '-K',
      path.join(paths.tlsDirectory, 'key.pem'),
    ]);
    assert.deepEqual(configureTls(['node', '--version']), ['node', '--version']);
  });
});

describe('server start', () => {
  it('runs the installed http-server in this process with the given arguments', () => {
    const packageDirectory = path.join(paths.httpServerInstallDir, 'node_modules', 'http-server');
    mkdirSync(path.join(packageDirectory, 'bin'), { recursive: true });
    writeFileSync(path.join(paths.httpServerInstallDir, 'package.json'), '{}');
    writeFileSync(
      path.join(packageDirectory, 'package.json'),
      JSON.stringify({ name: 'http-server', bin: { 'http-server': './bin/http-server' } })
    );
    writeFileSync(
      path.join(packageDirectory, 'bin', 'http-server'),
      'globalThis.startedHttpServer = { pid: process.pid, argv: process.argv.slice(2) };'
    );

    runHttpServer(['dist', '-p', '4000']);

    assert.deepEqual(globalThis.startedHttpServer, { pid: process.pid, argv: ['dist', '-p', '4000'] });
  });

  it('exits with 1 and the reason when the configuration is refused', () => {
    copyFileSync(ENTRYPOINT, path.join(scratch, 'docker-entrypoint.mjs'));

    const result = spawnSync(process.execPath, [path.join(scratch, 'docker-entrypoint.mjs'), ...SERVER_COMMAND], {
      env: { PATH: process.env.PATH, NOVU_TLS_ENABLED: 'true', VITE_API_HOSTNAME: 'https://api.example.com' },
      encoding: 'utf8',
    });

    assert.equal(result.status, 1);
    assert.match(result.stderr, /only supported on enterprise self-hosted dashboard images/);
    assert.match(readFileSync(paths.indexHtml, 'utf8'), /VITE_API_HOSTNAME: 'https:\/\/api\.example\.com',/);
  });
});
