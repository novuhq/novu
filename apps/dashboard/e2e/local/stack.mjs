import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const community = '../../../docker/community';
const file = '.env.community';
const up = process.argv[2] === 'up';
if (up && !existsSync(file)) {
  const secret = (bytes = 32) => randomBytes(bytes).toString('hex');
  const settings = [
    `JWT_SECRET=${secret()}`,
    `STORE_ENCRYPTION_KEY=${secret(16)}`,
    `NOVU_SECRET_KEY=${secret()}`,
    `MONGO_INITDB_ROOT_PASSWORD=${secret()}`,
    'LOCAL_EMAIL=agent@example.com',
    `LOCAL_PASSWORD=Qa1!${secret(12)}`,
  ];
  writeFileSync(file, `${settings.join('\n')}\n`, { flag: 'wx', mode: 0o600 });
}

const { HOME, PATH, DOCKER_HOST, DOCKER_CONTEXT } = process.env;
const host = 'http://127.0.0.1';
const args = [
  'compose',
  '-p',
  'novu-dashboard-e2e',
  '--env-file',
  `${community}/.env.example`,
  '-f',
  `${community}/docker-compose.yml`,
  '-f',
  'local/compose.yaml',
];
execFileSync('docker', [...args, ...(up ? ['up', '-d', '--wait', '--wait-timeout', '180'] : ['down'])], {
  stdio: 'inherit',
  env: {
    HOME,
    PATH,
    DOCKER_HOST,
    DOCKER_CONTEXT,
    ...parseEnv(readFileSync(file, 'utf8')),
    API_PORT: '14300',
    WS_PORT: '14302',
    API_ROOT_URL: `${host}:14300`,
    VITE_API_HOSTNAME: `${host}:14300`,
    VITE_WEBSOCKET_HOSTNAME: `${host}:14302`,
    FRONT_BASE_URL: `${host}:14400`,
  },
});
