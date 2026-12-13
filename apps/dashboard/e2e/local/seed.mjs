import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const { LOCAL_EMAIL: email, LOCAL_PASSWORD: password } = parseEnv(readFileSync('.env.community', 'utf8'));
const api = 'http://127.0.0.1:14300';

async function request(path, authorization, body, allowStatus) {
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(authorization && { Authorization: authorization }) },
    body: JSON.stringify(body),
    redirect: 'error',
  });
  if (response.status === allowStatus) return null;
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return (await response.json()).data;
}

const account = { email, password };
const session =
  (await request('/v1/auth/login', null, account, 401)) ??
  (await request('/v1/auth/register', null, {
    ...account,
    firstName: 'Agent',
    lastName: 'Local',
    organizationName: 'Novu E2E',
  }));
const bearer = `Bearer ${session.token}`;
const user = await request('/v1/users/me', bearer);
const environments = await request('/v1/environments', bearer);
const dev = environments.find((environment) => environment.name === 'Development');
const authorization = `ApiKey ${dev.apiKeys[0].key}`;
const integrations = await request('/v1/integrations', authorization);
const mailpit =
  integrations.find((integration) => integration.identifier === 'mailpit') ??
  (await request('/v1/integrations', authorization, {
    name: 'Mailpit',
    identifier: 'mailpit',
    providerId: 'nodemailer',
    channel: 'email',
    active: true,
    check: false,
    credentials: {
      host: 'mailpit',
      port: '1025',
      secure: false,
      ignoreTls: true,
      from: 'no-reply@example.com',
      senderName: 'Novu E2E',
    },
  }));
if (!mailpit.primary) await request(`/v1/integrations/${mailpit._id}/set-primary`, authorization, {});
await request('/v1/subscribers', authorization, { subscriberId: user._id, email, firstName: user.firstName });

const workflowId = 'all-channels-workflow';
if (!(await request(`/v2/workflows/${workflowId}`, authorization, undefined, 404))) {
  await request('/v2/workflows', authorization, {
    name: 'All channels',
    workflowId,
    active: true,
    __source: 'editor',
    steps: [
      {
        type: 'in_app',
        name: 'In-App',
        controlValues: {
          subject: 'In-app {{payload.name}}',
          body: 'Hi {{subscriber.firstName}}, in-app {{payload.name}}',
        },
      },
      {
        type: 'email',
        name: 'Email',
        controlValues: {
          editorType: 'html',
          subject: 'Bridge email {{payload.name}}',
          body: '<p>Hello {{subscriber.firstName}}, {{payload.name}}</p>',
        },
      },
    ],
  });
}
console.log('Development ready: http://127.0.0.1:14400 (Mailpit: http://127.0.0.1:18025)');
