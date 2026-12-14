// Container health probe: ["CMD", "node", "healthcheck.mjs"]
import http from 'node:http';
import https from 'node:https';

const env = process.env;
const isTlsEnabled = ['true', '1', 'yes'].includes((env.NOVU_TLS_ENABLED ?? '').trim().toLowerCase());
const contextPath = [env.GLOBAL_CONTEXT_PATH, env.API_CONTEXT_PATH]
  .filter(Boolean)
  .map((part) => `${part}/`)
  .join('');

const request = (isTlsEnabled ? https : http).get(
  {
    host: '127.0.0.1',
    port: env.PORT || 3000,
    path: `/${contextPath}v1/health-check`,
    timeout: 4000,
    // The probe stays on loopback, where the certificate name cannot match.
    rejectUnauthorized: false,
  },
  (response) => {
    response.resume();
    process.exit(response.statusCode === 200 ? 0 : 1);
  }
);

request.on('timeout', () => request.destroy());
request.on('error', () => process.exit(1));
