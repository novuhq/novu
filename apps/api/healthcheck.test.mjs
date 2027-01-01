// Covers the health probes of api, worker and ws, which share one implementation.
// Run with: node --test apps/api/healthcheck.test.mjs
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const APPS = fileURLToPath(new URL('..', import.meta.url));
const PROBES = {
  api: { script: path.join(APPS, 'api', 'healthcheck.mjs'), contextVariable: 'API_CONTEXT_PATH' },
  worker: { script: path.join(APPS, 'worker', 'healthcheck.mjs'), contextVariable: 'API_CONTEXT_PATH' },
  ws: { script: path.join(APPS, 'ws', 'healthcheck.mjs'), contextVariable: 'WS_CONTEXT_PATH' },
};

function runProbe(script, environment) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [script],
      { env: { PATH: process.env.PATH, ...environment } },
      (error, _stdout, stderr) => resolve({ code: error ? error.code : 0, stderr })
    );
  });
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function respond(healthyPath) {
  return (request, response) => {
    response.statusCode = request.url === healthyPath ? 200 : 404;
    response.end();
  };
}

// A self-signed certificate for a name that is not localhost, as a deployment would have.
function createCertificate(directory, name) {
  const key = path.join(directory, `${name}.key.pem`);
  const cert = path.join(directory, `${name}.cert.pem`);
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      `/CN=${name}.novu.internal`,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' }
  );

  return { key, cert, keyPem: readFileSync(key, 'utf8'), certPem: readFileSync(cert, 'utf8') };
}

const base64 = (text) => Buffer.from(text).toString('base64');

describe('health probe', () => {
  let scratch;
  let plainServer;
  let plainPort;
  let prefixedServer;
  let prefixedPort;
  let tlsServer;
  let tlsPort;
  let configured;
  let other;

  before(async () => {
    scratch = mkdtempSync(path.join(tmpdir(), 'healthcheck-'));
    configured = createCertificate(scratch, 'configured');
    other = createCertificate(scratch, 'other');

    plainServer = http.createServer(respond('/v1/health-check'));
    prefixedServer = http.createServer(respond('/global/service/v1/health-check'));
    tlsServer = https.createServer({ key: configured.keyPem, cert: configured.certPem }, respond('/v1/health-check'));
    [plainPort, prefixedPort, tlsPort] = await Promise.all([
      listen(plainServer),
      listen(prefixedServer),
      listen(tlsServer),
    ]);
  });

  after(() => {
    for (const server of [plainServer, prefixedServer, tlsServer]) {
      server.close();
    }
    rmSync(scratch, { recursive: true, force: true });
  });

  for (const [service, { script, contextVariable }] of Object.entries(PROBES)) {
    it(`${service}: passes on 200 and fails on another status`, async () => {
      assert.equal((await runProbe(script, { PORT: plainPort })).code, 0);

      const unhealthy = await runProbe(script, { PORT: prefixedPort });
      assert.equal(unhealthy.code, 1);
      assert.match(unhealthy.stderr, /status 404/);
    });

    it(`${service}: follows the global and the service context path`, async () => {
      const environment = { PORT: prefixedPort, GLOBAL_CONTEXT_PATH: 'global', [contextVariable]: 'service' };

      assert.equal((await runProbe(script, environment)).code, 0);
    });
  }

  const { script } = PROBES.api;

  it('fails when nothing listens', async () => {
    const closed = http.createServer();
    const port = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));

    assert.equal((await runProbe(script, { PORT: port })).code, 1);
  });

  it('reads settings from the injected secret bundle, which the container variables override', async () => {
    const bundle = JSON.stringify({ PORT: plainPort });

    assert.equal((await runProbe(script, { NOVU_SECRETS_JSON: bundle })).code, 0);
    assert.equal((await runProbe(script, { NOVU_SECRETS_JSON: bundle, PORT: prefixedPort })).code, 1);
  });

  it('verifies TLS against the configured certificate and CA, inline or mounted', async () => {
    const inline = {
      PORT: tlsPort,
      NOVU_TLS_ENABLED: 'true',
      NOVU_TLS_CERT_BASE64: base64(configured.certPem),
      NOVU_TLS_CA_BASE64: base64(configured.certPem),
    };
    const mounted = {
      PORT: tlsPort,
      NOVU_TLS_ENABLED: 'true',
      NOVU_TLS_CERT_FILE: configured.cert,
      NOVU_TLS_CA_FILE: configured.cert,
    };

    assert.equal((await runProbe(script, inline)).code, 0);
    assert.equal((await runProbe(script, mounted)).code, 0);
  });

  it('takes the TLS settings from the injected secret bundle too', async () => {
    const bundle = JSON.stringify({
      NOVU_TLS_ENABLED: 'true',
      NOVU_TLS_CERT_BASE64: base64(configured.certPem),
      NOVU_TLS_CA_BASE64: base64(configured.certPem),
    });

    assert.equal((await runProbe(script, { PORT: tlsPort, NOVU_SECRETS_JSON: bundle })).code, 0);
  });

  it('rejects a server certificate the configured CA did not sign', async () => {
    const result = await runProbe(script, {
      PORT: tlsPort,
      NOVU_TLS_ENABLED: 'true',
      NOVU_TLS_CERT_FILE: configured.cert,
      NOVU_TLS_CA_FILE: other.cert,
    });

    assert.equal(result.code, 1);
  });

  it('rejects a trusted certificate that is not the configured one', async () => {
    const result = await runProbe(script, {
      PORT: tlsPort,
      NOVU_TLS_ENABLED: 'true',
      NOVU_TLS_CERT_FILE: other.cert,
      NOVU_TLS_CA_FILE: configured.cert,
    });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /other than NOVU_TLS_CERT/);
  });

  it('fails when TLS is enabled without its material, or against a plain server', async () => {
    assert.equal((await runProbe(script, { PORT: tlsPort, NOVU_TLS_ENABLED: 'true' })).code, 1);

    const plain = await runProbe(script, {
      PORT: plainPort,
      NOVU_TLS_ENABLED: 'true',
      NOVU_TLS_CERT_FILE: configured.cert,
      NOVU_TLS_CA_FILE: configured.cert,
    });
    assert.equal(plain.code, 1);
  });

  it('is one implementation: the three files differ only in their two constants', () => {
    const normalized = Object.values(PROBES).map(({ script: file }) =>
      readFileSync(file, 'utf8')
        .replace(/^const DEFAULT_PORT = \d+;$/m, 'const DEFAULT_PORT = 0;')
        .replace(/^const CONTEXT_PATH_VARIABLE = '\w+';$/m, "const CONTEXT_PATH_VARIABLE = '';")
    );

    assert.equal(normalized[1], normalized[0]);
    assert.equal(normalized[2], normalized[0]);
  });
});
