import { type CopilotApi, CopilotApiError, type CopilotWorkflow } from './api';
import type { CopilotTurn } from './stream';

export type CopilotCommandDeps = {
  api: CopilotApi;
  /** Where the API is, for messages only. */
  apiUrl: string;
  /**
   * The connection flags the caller gave on the command line. The next command it is told to run needs the same ones,
   * or it signs in again by its own rules and may reach another workspace.
   */
  givenFlags?: { apiUrl?: boolean; secretKey?: boolean };
  /** One line at a time, written for an agent to read. The secret key never goes through here. */
  print: (line: string) => void;
};

export type CopilotOptions = {
  /** The trigger identifier of an existing workflow to change. Without it the Copilot creates a new one. */
  workflow?: string;
  /**
   * The app event a new workflow is for, in lowercase letters, digits and hyphens. The Copilot is asked to use it as
   * the trigger identifier, so the workflow has the name the user chose.
   */
  event?: string;
};

const EVENT_NAME_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A failure with a reason the agent can act on. */
export class CopilotError extends Error {}

const TEMPLATE_HINT =
  'To create a simple In-app + Email workflow without the Copilot, run `npx novu setup workflow <event>`.';

/**
 * `novu copilot "<request>"`: has the Novu Copilot build a workflow from a description, or change the one named by
 * `--workflow`, and prints the result. The Copilot works on workflows only.
 */
export async function runCopilot(request: string, options: CopilotOptions, deps: CopilotCommandDeps): Promise<void> {
  const text = request.trim();
  if (!text) {
    throw new CopilotError('Say what to build, for example: npx novu copilot "Tell the customer their order shipped".');
  }

  const environment = await call(deps, () => deps.api.getEnvironment());
  if (environment.type !== 'dev') {
    throw new CopilotError(
      `This key is for the ${environment.name || 'unknown'} environment. The Copilot changes workflows directly, so use the Development environment's secret key.`
    );
  }

  const target = options.workflow?.trim();
  const existing = target ? await call(deps, () => deps.api.findWorkflow(target)) : undefined;
  if (target && !existing) {
    throw new CopilotError(
      `There is no workflow ${target} in ${environment.name}. Run \`npx novu setup status\` to list the workflows.`
    );
  }

  const event = resolveEvent(options, !!existing);

  const chatId = await call(deps, () => deps.api.createChat(existing?.id), { opensCopilot: true });
  deps.print(
    existing
      ? `Asking the Copilot to change ${existing.workflowId}. This can take a minute.`
      : 'Asking the Copilot to build a workflow. This can take a minute.'
  );

  // The name passed the check above, so it adds nothing but an identifier to the request.
  const message = event ? `${text}\n\n${identifierRequest(event)}` : text;
  const turn = await call(deps, () => deps.api.send(chatId, message));
  const workflowId = existing?.id ?? turn.createdWorkflowId;

  if (turn.error) {
    const created = turn.createdWorkflowId
      ? ' It had already created a workflow; run `npx novu setup status` to see it.'
      : '';
    throw new CopilotError(`The Copilot stopped: ${turn.error}${created}`);
  }

  if (turn.text) {
    deps.print(`Copilot: ${turn.text}`);
  }

  if (turn.failedTools.length > 0) {
    throw new CopilotError(describeFailedTools(turn));
  }

  if (!workflowId) {
    throw new CopilotError('The Copilot did not create a workflow. Give it more detail and run the command again.');
  }

  if (turn.tools.length > 0) {
    await call(deps, () => deps.api.keepChanges(chatId, turn.messageId));
  }

  const workflow = await call(deps, () => deps.api.findWorkflow(workflowId));
  if (!workflow) {
    throw new CopilotError(
      'The Copilot finished, but the workflow could not be read back. Run `npx novu setup status`.'
    );
  }

  printWorkflow(workflow, { changed: turn.tools.length > 0, created: !existing }, deps);

  printOtherIdentifier(event, workflow, deps);
}

/**
 * Novu makes a workflow's identifier from its name, so the Copilot is given a name that makes the wanted one:
 * `payment-failed` becomes "Payment failed".
 */
function identifierRequest(event: string): string {
  const words = event.replace(/-/g, ' ');
  const name = words.charAt(0).toUpperCase() + words.slice(1);

  return `Name the workflow "${name}", so that its identifier is exactly \`${event}\`.`;
}

/** The event name a new workflow should get as its identifier, checked to be a plain name. */
function resolveEvent(options: CopilotOptions, changesExisting: boolean): string | undefined {
  const event = options.event?.trim();
  if (!event) {
    return undefined;
  }
  if (changesExisting) {
    throw new CopilotError('--event names a new workflow. Leave it out when you change one with --workflow.');
  }
  if (!EVENT_NAME_REGEX.test(event)) {
    throw new CopilotError('--event takes lowercase letters, digits and hyphens only, for example `order-shipped`.');
  }

  return event;
}

/** The Copilot is asked for an identifier, not made to use it, so the agent is told when it chose another. */
function printOtherIdentifier(event: string | undefined, workflow: CopilotWorkflow, deps: CopilotCommandDeps): void {
  if (event && workflow.workflowId !== event) {
    deps.print(
      `The Copilot named this workflow ${workflow.workflowId}, not ${event}. Use ${workflow.workflowId} in the app's code and in the test command, and tell the user.`
    );
  }
}

function printWorkflow(
  workflow: CopilotWorkflow,
  outcome: { changed: boolean; created: boolean },
  deps: CopilotCommandDeps
): void {
  const { print } = deps;
  const verb = outcome.created ? 'Created' : outcome.changed ? 'Changed' : 'Did not change';
  print(`${verb} workflow ${workflow.workflowId} (${workflow.name}).`);

  print(workflow.steps.length === 0 ? 'Steps: none.' : 'Steps:');
  for (const step of workflow.steps) {
    print(`- ${step.type} "${step.name}"${step.subject ? `: ${step.subject}` : ''}`);
  }

  if (workflow.payload.length > 0) {
    const fields = workflow.payload.map((field) => `${field.name}${field.required ? ' (required)' : ''}`);
    print(`Payload: ${fields.join(', ')}`);
  }

  print(`Trigger identifier: ${workflow.workflowId}`);
  print(
    `Next: send a test with \`npx novu setup test ${workflow.workflowId} --subscriber-id <id>${payloadFlag(workflow)}${connectionFlags(deps)}\`.`
  );
  print(
    "Replace <id> and the example values with the app's own through single-quoted variables, as the setup guide shows."
  );
}

/** The API address is repeated as given. The key is never printed: the agent is told to pass the one it used. */
function connectionFlags(deps: CopilotCommandDeps): string {
  const apiUrl = deps.givenFlags?.apiUrl ? ` --api-url ${deps.apiUrl}` : '';
  const secretKey = deps.givenFlags?.secretKey ? ' --secret-key <the same key>' : '';

  return `${apiUrl}${secretKey}`;
}

/** Changes the Copilot made before a tool failed stay in the workflow, so the agent is told to look. */
function describeFailedTools(turn: CopilotTurn): string {
  const failures = turn.failedTools.map((failed) => `${failed.name}: ${failed.error}`).join('; ');
  const partly =
    turn.tools.length > 0 || turn.createdWorkflowId
      ? ' Part of the request was applied; run `npx novu setup status` to see the workflow.'
      : ' Nothing was changed.';

  return `The Copilot could not finish the request (${failures}).${partly}`;
}

/**
 * A `--payload` for the test trigger. The example comes from the API, which makes it from the workflow's payload
 * schema, so every field has a value of the right type and the trigger passes the workflow's payload check. Without
 * one, the agent is told that a payload is needed, not given a wrong one.
 */
function payloadFlag(workflow: CopilotWorkflow): string {
  if (workflow.payloadExample && Object.keys(workflow.payloadExample).length > 0) {
    return ` --payload ${shellQuote(JSON.stringify(workflow.payloadExample))}`;
  }

  return workflow.payload.some((field) => field.required) ? ' --payload <json with the required fields>' : '';
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** Turns an API failure into a line the agent can act on. */
async function call<T>(
  deps: CopilotCommandDeps,
  request: () => Promise<T>,
  options: { opensCopilot?: boolean } = {}
): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof CopilotApiError)) {
      throw error;
    }
    if (error.status === 401) {
      throw new CopilotError(
        `The Novu API at ${deps.apiUrl} did not accept the secret key. Check the key and --api-url, or run \`npx novu init --onboarding\` to sign in again.`
      );
    }
    // 404 on opening a chat: the Copilot is switched off for the organization, or this API has no Copilot at all
    // (Community edition), where the route itself is missing.
    if (error.status === 404 && (options.opensCopilot || /feature not enabled/i.test(error.message))) {
      throw new CopilotError(
        `The Copilot is not available for this organization or Novu installation. ${TEMPLATE_HINT}`
      );
    }
    throw new CopilotError(error.message);
  }
}
