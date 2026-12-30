import { AGENT_SETUP_STEPS, type AgentSetupProgress, AgentSetupStepEnum } from '@novu/shared';

type StepGuide = { title: string; instructions: string[] };

/**
 * A value from the project or the user goes into a single-quoted shell variable first, never straight into a command:
 * the shell runs `$(...)` and backticks inside double quotes, and it does not inside single quotes.
 */
const QUOTING_RULE =
  'Put each value in a single-quoted variable first and pass the variable in double quotes, in the same shell call. If a value has a single quote or a line break, ask the user.';

/** What to do with a workflow that was just made. The user sends the first notification, not the agent. */
export const TRIGGER_IN_APP_HINT =
  "Next: trigger it in the app's server code, where its event happens. Do not send a test yourself: the user sends the first notification from the Novu dashboard.";

/**
 * What the agent does in each step, one step at a time. A step the agent reports ends with the command that reports
 * it; a step Novu reads from its own data ends with `setup next`, which shows whether Novu has seen it yet.
 */
const GUIDE: Record<AgentSetupStepEnum, StepGuide> = {
  [AgentSetupStepEnum.SIGNED_IN]: {
    title: 'Sign in to Novu',
    instructions: ['Run `npx novu init --onboarding` and ask the user to approve the sign-in in the Novu dashboard.'],
  },
  [AgentSetupStepEnum.EVENTS_FOUND]: {
    title: 'Choose the app events to notify users about',
    instructions: [
      "Read the app's code and find 3 events that should notify its users, for example an order that shipped or a payment that failed.",
      'Show the 3 options to the user and ask which to set up: one of them, or all 3. Continue with the chosen events only.',
      `Then run \`npx novu setup done events-found --note "$NOVU_NOTE"\`, with \`NOVU_NOTE='<the chosen event names, separated by commas>'\` set first. ${QUOTING_RULE}`,
    ],
  },
  [AgentSetupStepEnum.WORKFLOWS_CREATED]: {
    title: 'Create a workflow for each chosen event',
    instructions: [
      "For each chosen event, run `NOVU_DESCRIPTION='<what the notification tells the user and what data it shows>'` and `npx novu copilot \"$NOVU_DESCRIPTION\" --event <event>`, with the event's name in lowercase letters, digits and hyphens.",
      QUOTING_RULE,
      'If the Copilot is not available, run `npx novu setup workflow <event>` instead.',
      "In the app's server code, trigger each workflow where its event happens, with the trigger identifier and the payload fields the command printed. The server client reads the key from `process.env.NOVU_SECRET_KEY`, which the sign-in wrote to the app's env file. If it is not there, run `npx novu setup env` in the app's folder; do not ask the user for the key.",
      'Then run `npx novu setup next`.',
    ],
  },
  [AgentSetupStepEnum.INBOX_ADDED]: {
    title: 'Add the Inbox to the app',
    instructions: [
      'Run `npx novu setup status` to read the application identifier.',
      "Add Novu's `<Inbox />` component to the app's layout, with that application identifier and the id of the signed-in user as the subscriber.",
      'If the status lists a backend URL and a socket URL, this is not the US cloud: give both to `<Inbox />` and the backend URL to the server client.',
      'Then run `npx novu setup done inbox-added`.',
    ],
  },
  [AgentSetupStepEnum.INBOX_LOADED]: {
    title: 'Open the app so the Inbox loads',
    instructions: [
      'Start the app and ask the user to open a page that shows the Inbox while signed in. Novu sees the first time it loads.',
      'Then run `npx novu setup next`.',
    ],
  },
  [AgentSetupStepEnum.FIRST_NOTIFICATION]: {
    title: 'The user sends the first notification',
    instructions: [
      'Do not send a notification yourself, and do not run the app code that triggers one. The user sends the first notification.',
      'Ask the user to send it from the Novu dashboard, with "Send notification" on the setup screen or "Test workflow" on the page of a workflow, and to look for it in the Inbox of their app.',
      'For "Test workflow", tell the user which subscriber to select: the id that the app gives `<Inbox />` for the signed-in user. The form starts with the id of their Novu account, which the Inbox of the app does not show. If the app gives `<Inbox />` a `context`, the user must enter the same context.',
      'Your part ends here, so do not wait for the notification. Tell the user which workflows you created, which files you changed and anything you could not do.',
    ],
  },
};

export function stepTitle(step: AgentSetupStepEnum): string {
  return GUIDE[step].title;
}

/** The lines that tell the agent where the setup stands and what to do now. */
export function guideLines(progress: AgentSetupProgress): string[] {
  const done = progress.steps.filter((step) => step.status === 'completed').length;
  const lines = [`Setup progress: ${done} of ${progress.steps.length} steps done.`];

  for (const step of progress.steps) {
    const note = step.note ? ` (${step.note})` : '';
    lines.push(`${step.status === 'completed' ? '[x]' : '[ ]'} ${stepTitle(step.id)}${note}`);
  }

  if (!progress.currentStep) {
    lines.push('The setup is complete. Tell the user that Novu is set up and that the dashboard shows the result.');

    return lines;
  }

  lines.push(`Current step: ${stepTitle(progress.currentStep)}`, ...GUIDE[progress.currentStep].instructions);

  return lines;
}

/** Every step at once, for a Novu installation that does not keep setup progress. */
export function fullGuideLines(): string[] {
  const lines = ['This Novu installation does not keep setup progress. Do these steps in order:'];

  AGENT_SETUP_STEPS.forEach((step, index) => {
    lines.push(`${index + 1}. ${stepTitle(step)}`);
    for (const instruction of GUIDE[step].instructions) {
      // Nothing is saved here, so the commands that report or reread progress would only confuse the agent.
      if (!instruction.startsWith('Then run `npx novu setup')) {
        lines.push(`   ${instruction}`);
      }
    }
  });

  return lines;
}
