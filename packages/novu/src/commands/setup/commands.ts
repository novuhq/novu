import { type SetupApi, SetupApiError, type SetupEnvironment } from './api';
import { SetupError } from './setup';

export type SetupCommandDeps = {
  api: SetupApi;
  /** One line at a time, written for an agent to read. The secret key never goes through here. */
  print: (line: string) => void;
};

export type CreateWorkflowOptions = { name?: string; subject?: string; body?: string };

export type SendTestOptions = { subscriberId: string; email?: string; payload?: string };

const SIGN_IN_AGAIN = 'Run `npx novu init --onboarding` to sign in again.';
const WORKFLOW_ID_REGEX = /^[a-zA-Z0-9]+(?:[-_.][a-zA-Z0-9]+)*$/;

/** `novu setup status`: where the agent is signed in, what `<Inbox />` needs and which workflows exist. */
export async function runStatus(deps: SetupCommandDeps): Promise<void> {
  const environment = await developmentEnvironment(deps.api);
  const workflows = await call(() => deps.api.listWorkflows());

  deps.print(`Environment: ${environment.name} (${environment.id})`);
  deps.print(`Organization: ${environment.organizationId}`);
  deps.print(`Application identifier for <Inbox />: ${environment.applicationIdentifier}`);

  if (workflows.length === 0) {
    deps.print('Workflows: none yet.');
    deps.print('Next: create one workflow for each app event with `npx novu setup workflow <event>`.');

    return;
  }

  deps.print(`Workflows: ${workflows.length}`);
  for (const workflow of workflows) {
    deps.print(`- ${workflow.workflowId} (${workflow.name}): ${workflow.stepTypes.join(', ') || 'no steps'}`);
  }
}

/** `novu setup workflow <event>`: one In-app + Email workflow for an app event. Running it again changes nothing. */
export async function runCreateWorkflow(
  event: string,
  options: CreateWorkflowOptions,
  deps: SetupCommandDeps
): Promise<void> {
  const workflowId = toWorkflowId(event);
  const name = options.name?.trim() || toName(workflowId);
  const subject = options.subject?.trim() || name;
  const body = options.body?.trim() || name;

  await developmentEnvironment(deps.api);

  const existing = await call(() => deps.api.findWorkflow(workflowId));
  if (existing) {
    deps.print(`Workflow ${workflowId} already exists (${existing.name}). Nothing changed.`);
    deps.print(`Trigger identifier: ${workflowId}`);

    return;
  }

  await call(() =>
    deps.api.createWorkflow({
      workflowId,
      name,
      steps: [
        { name: 'In-App', type: 'in_app', controlValues: { subject, body } },
        {
          name: 'Email',
          type: 'email',
          controlValues: { subject, body: `<p>${escapeHtml(body)}</p>`, editorType: 'html' },
        },
      ],
    })
  );

  deps.print(`Created workflow ${workflowId} (${name}) with an In-app step and an Email step.`);
  deps.print(`Trigger identifier: ${workflowId}`);
  deps.print(`Next: send a test with \`npx novu setup test ${workflowId} --subscriber-id <id>\`.`);
}

/** `novu setup test <workflow>`: triggers the workflow once for one subscriber. */
export async function runSendTest(workflowId: string, options: SendTestOptions, deps: SetupCommandDeps): Promise<void> {
  const subscriberId = options.subscriberId?.trim();
  if (!subscriberId) {
    throw new SetupError('Pass --subscriber-id <id>: the id your app gives <Inbox /> for the signed-in user.');
  }
  const payload = parsePayload(options.payload);
  const email = options.email?.trim() || undefined;

  await developmentEnvironment(deps.api);

  const result = await call(() => deps.api.trigger({ workflowId, subscriberId, email, payload }));
  // Novu acknowledges a trigger it does not run, for example of an inactive workflow, so only `processed` is a send.
  if (!result.acknowledged || result.errors.length > 0 || result.status !== 'processed') {
    const reason = result.errors.join('; ') || `status ${result.status || 'unknown'}`;
    throw new SetupError(`Novu did not accept the test for ${workflowId}: ${reason}`);
  }

  deps.print(`Sent a test of ${workflowId} to subscriber ${subscriberId}.`);
  if (result.transactionId) {
    deps.print(`Transaction: ${result.transactionId}`);
  }
  deps.print(
    email
      ? `The Email step sends to ${email}.`
      : 'No --email was given. The Email step sends only if this subscriber already has an email address.'
  );
  deps.print(`Next: check that the notification shows in <Inbox /> for subscriber ${subscriberId}.`);
}

/** Every setup command acts on Development only, so a key of another environment stops here. */
async function developmentEnvironment(api: SetupApi): Promise<SetupEnvironment> {
  const environment = await call(() => api.getEnvironment());
  if (environment.type !== 'dev') {
    throw new SetupError(
      `This sign-in is for the ${environment.name || 'unknown'} environment. Setup commands work on Development only. ${SIGN_IN_AGAIN}`
    );
  }

  return environment;
}

/** Turns an API failure into a line the agent can act on. */
async function call<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof SetupApiError && error.status === 401) {
      throw new SetupError(`Novu no longer accepts this sign-in. ${SIGN_IN_AGAIN}`);
    }
    if (error instanceof SetupApiError) {
      throw new SetupError(error.message);
    }
    throw error;
  }
}

function toWorkflowId(event: string): string {
  const trimmed = event.trim();
  if (WORKFLOW_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) {
    throw new SetupError('Give the app event a name with letters or digits, for example `order-shipped`.');
  }

  return slug;
}

function toName(workflowId: string): string {
  const words = workflowId.replace(/[-_.]+/g, ' ');

  return words.charAt(0).toUpperCase() + words.slice(1);
}

function parsePayload(raw: string | undefined): Record<string, unknown> {
  if (!raw?.trim()) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SetupError('--payload must be a JSON object, for example \'{"orderId":"123"}\'.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SetupError('--payload must be a JSON object, for example \'{"orderId":"123"}\'.');
  }

  return parsed as Record<string, unknown>;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
