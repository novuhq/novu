import { AGENT_SETUP_STEPS, type AgentSetupProgress, AgentSetupStepEnum } from '@novu/shared';
import { inboxHostLines, serverClientHostLines } from './inbox-hosts';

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
 * Stand in for the lines that name the hosts of a Novu that is not the US cloud. They are filled in with the API the
 * agent is signed in to, and are left out on the US cloud.
 */
const SERVER_CLIENT_HOST = '{server-client-host}';
const INBOX_HOSTS = '{inbox-hosts}';

/**
 * How the agent makes the Inbox look like the app around it. The details that are easy to get wrong come from how
 * `@novu/js` uses the variables: it scales `fontSize` and `borderRadius`, draws `colorNeutral` nearly transparent, and
 * has no variable for the font.
 */
const INBOX_STYLING_INSTRUCTIONS = [
  "Make the Inbox look like a part of the app, not like Novu's default. First read the app's design: its theme file, CSS variables or Tailwind config, and an existing popover, menu or card near the place of the Inbox. Use only values you find there, and do not change the app's own styles.",
  'Set them in the `appearance` prop of `<Inbox />`. Set `variables` first: `colorBackground`, `colorForeground`, `colorPrimary`, `colorPrimaryForeground`, `colorSecondary`, `colorSecondaryForeground`, `colorCounter`, `colorCounterForeground`, `colorNeutral`, `colorRing`, `fontSize` and `borderRadius`. Leave out a variable the app has no value for.',
  'If the app has CSS variables, pass them as a full CSS value, for example `var(--primary)`, or `hsl(var(--primary))` when the variable holds only the numbers. The Inbox then follows the light and dark mode of the app. If the app has a dark mode without CSS variables, give the values of the active mode.',
  "`colorNeutral` is for borders and hover backgrounds, and the Inbox draws it nearly transparent: give it the app's text color, not its light border color.",
  "`fontSize` is a base that the Inbox scales down: the text of a notification is 0.766 of it and the title in the header is 0.875 of it. Divide the text size of the app's menus and lists by 0.766, for example `18.3px` for text of 14px.",
  "There is no variable for the font. The Inbox inherits the font family from the element around it, so put it where the app's font applies.",
  "`borderRadius` is the radius of the app's buttons. The Inbox popover gets twice that radius, so set the `borderRadius` of `inbox__popoverContent` in `elements` to the radius of the app's popovers.",
  'Use `elements` with style objects only for what the variables cannot do, for example the border and shadow of `inbox__popoverContent` or the weight of `notificationSubject`.',
  'Match the bell to the icon buttons next to it in size, color and spacing. If the app has its own icon set, pass its bell as `icons.bell`. The bell of Novu takes its color from `colorForeground`.',
];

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
      SERVER_CLIENT_HOST,
      'Then run `npx novu setup next`.',
    ],
  },
  [AgentSetupStepEnum.INBOX_ADDED]: {
    title: 'Add the Inbox to the app',
    instructions: [
      'Run `npx novu setup status` to read the application identifier.',
      "Add Novu's `<Inbox />` component to the app's layout, with that application identifier and the id of the signed-in user as the subscriber.",
      INBOX_HOSTS,
      ...INBOX_STYLING_INSTRUCTIONS,
      // Here and not in the next step: a running app can load the Inbox before this step is reported, and Novu then skips that step.
      'Start the app if it is not running and check the result. If you can see the page, open the Inbox and compare it with the UI around it: font, text size, colors, corners and the bell, in light and dark mode if the app has both. Fix what does not match. If you cannot see it, ask the user if it matches.',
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

/** The instructions of a step, with the hosts of the Novu at `apiUrl` where the step needs them. */
function stepInstructions(step: AgentSetupStepEnum, apiUrl: string | undefined): string[] {
  return GUIDE[step].instructions.flatMap((instruction) => {
    if (instruction === SERVER_CLIENT_HOST) {
      return serverClientHostLines(apiUrl);
    }
    if (instruction === INBOX_HOSTS) {
      return inboxHostLines(apiUrl);
    }

    return [instruction];
  });
}

/** The lines that tell the agent where the setup stands and what to do now. `apiUrl` is the API it is signed in to. */
export function guideLines(progress: AgentSetupProgress, apiUrl?: string): string[] {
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

  lines.push(`Current step: ${stepTitle(progress.currentStep)}`, ...stepInstructions(progress.currentStep, apiUrl));

  return lines;
}

/** Every step at once, for a Novu installation that does not keep setup progress. */
export function fullGuideLines(apiUrl?: string): string[] {
  const lines = ['This Novu installation does not keep setup progress. Do these steps in order:'];

  AGENT_SETUP_STEPS.forEach((step, index) => {
    lines.push(`${index + 1}. ${stepTitle(step)}`);
    for (const instruction of stepInstructions(step, apiUrl)) {
      // Nothing is saved here, so the commands that report or reread progress would only confuse the agent.
      if (!instruction.startsWith('Then run `npx novu setup')) {
        lines.push(`   ${instruction}`);
      }
    }
  });

  return lines;
}
