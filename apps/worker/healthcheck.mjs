// Container health probe: ["CMD", "node", "healthcheck.mjs"]
// The same file in api, worker and ws, apart from the two constants below.
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

const DEFAULT_PORT = 3004;
const CONTEXT_PATH_VARIABLE = 'API_CONTEXT_PATH';

function fail(reason) {
  console.error(`Health probe failed: ${reason}`);
  process.exit(1);
}

function readInjectedSecrets() {
  try {
    const bundle = JSON.parse(process.env.NOVU_SECRETS_JSON ?? '');

    return bundle !== null && typeof bundle === 'object' && !Array.isArray(bundle) ? bundle : {};
  } catch {
    return {};
  }
}

const injectedSecrets = readInjectedSecrets();

// As the server resolves it: the container's variable, else the injected secret bundle.
function setting(name) {
  const value = process.env[name] ?? injectedSecrets[name];

  return value === undefined || value === null ? '' : String(value).trim();
}

function readPem(prefix) {
  const base64 = setting(`${prefix}_BASE64`);

  return base64 ? Buffer.from(base64, 'base64').toString('utf8') : readFileSync(setting(`${prefix}_FILE`), 'utf8');
}

// Loopback is not a name the certificate has to cover, so the name check is
// replaced by a stricter one: the server must present exactly the configured
// certificate, on a chain the configured CA signs.
function tlsOptions() {
  const expectedFingerprint = new X509Certificate(readPem('NOVU_TLS_CERT')).fingerprint256;

  return {
    ca: [...tls.getCACertificates('default'), readPem('NOVU_TLS_CA')],
    checkServerIdentity: (_host, certificate) =>
      certificate.fingerprint256 === expectedFingerprint
        ? undefined
        : new Error('the server presented a certificate other than NOVU_TLS_CERT'),
  };
}

function probe() {
  const isTlsEnabled = ['true', '1', 'yes'].includes(setting('NOVU_TLS_ENABLED').toLowerCase());
  const contextPath = [setting('GLOBAL_CONTEXT_PATH'), setting(CONTEXT_PATH_VARIABLE)]
    .filter(Boolean)
    .map((part) => `${part}/`)
    .join('');

  const request = (isTlsEnabled ? https : http).get(
    {
      host: '127.0.0.1',
      port: setting('PORT') || DEFAULT_PORT,
      path: `/${contextPath}v1/health-check`,
      timeout: 4000,
      ...(isTlsEnabled ? tlsOptions() : {}),
    },
    (response) => {
      response.resume();

      if (response.statusCode !== 200) {
        fail(`status ${response.statusCode}`);
      }

      process.exit(0);
    }
  );

  request.on('timeout', () => request.destroy(new Error('timed out')));
  request.on('error', (error) => fail(error.message));
}

try {
  probe();
} catch (error) {
  fail(error.message);
}
