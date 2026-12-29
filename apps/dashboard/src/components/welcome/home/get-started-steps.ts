import { ChannelTypeEnum, type IIntegration } from '@novu/shared';

export type GetStartedStepId = 'create-workflow' | 'connect-email' | 'add-inbox' | 'trigger-from-app' | 'publish';

export type GetStartedStepStatus = 'completed' | 'pending';

export type GetStartedStep = {
  id: GetStartedStepId;
  title: string;
  description: string;
  status: GetStartedStepStatus;
  /** The label of the step's main action. A step without one tells the user where to act in its description. */
  actionLabel?: string;
  /** A prompt the user can copy for their coding agent, as a second way to do the step. */
  prompt?: string;
};

export type GetStartedState = {
  /** The id of a workflow the organization made, not Novu's demo workflow. */
  workflowId?: string;
  hasEmailProvider: boolean;
  hasInbox: boolean;
  /** The API accepted a trigger made with the Development secret key. */
  hasTriggeredWithSecretKey: boolean;
  hasProductionWorkflow: boolean;
  /** The setup prompt, for the Inbox step. */
  setupPrompt: string;
};

/** A provider the user connected: Novu's own demo providers do not count. */
function isOwnProvider(integration: IIntegration): boolean {
  return !integration.providerId.startsWith('novu-');
}

export function hasOwnEmailProvider(integrations: IIntegration[] | undefined): boolean {
  return Boolean(
    integrations?.some((integration) => integration.channel === ChannelTypeEnum.EMAIL && isOwnProvider(integration))
  );
}

export function hasConnectedInbox(integrations: IIntegration[] | undefined): boolean {
  return Boolean(
    integrations?.some(
      (integration) =>
        integration.channel === ChannelTypeEnum.IN_APP && isOwnProvider(integration) && Boolean(integration.connected)
    )
  );
}

function status(isDone: boolean): GetStartedStepStatus {
  return isDone ? 'completed' : 'pending';
}

/**
 * The steps from the first notification to Production, in order. Each one shows as done from what Novu can see.
 * Connecting the Novu MCP is not a step: Novu has no record of it, so it could never show as done. The screen
 * offers it in a card of its own.
 */
export function buildGetStartedSteps(state: GetStartedState): GetStartedStep[] {
  const workflow = state.workflowId ?? 'your workflow';

  return [
    {
      id: 'create-workflow',
      title: 'Create your first workflow',
      description: 'A workflow decides who gets a notification, on which channels, and when.',
      status: status(Boolean(state.workflowId)),
      actionLabel: 'Create workflow',
    },
    {
      id: 'connect-email',
      title: 'Connect an email provider',
      description: 'Send email from your own provider and domain, not from the Novu demo provider.',
      status: status(state.hasEmailProvider),
      actionLabel: 'Connect provider',
    },
    {
      id: 'add-inbox',
      title: 'Add the Inbox to your app',
      description: 'Paste one prompt into your coding agent. It adds <Inbox /> to your app and connects it to Novu.',
      status: status(state.hasInbox),
      actionLabel: 'Install Inbox',
      prompt: state.setupPrompt,
    },
    {
      id: 'trigger-from-app',
      title: 'Trigger from your app',
      description: `Call ${workflow} from your backend with your Development API key.`,
      status: status(state.hasTriggeredWithSecretKey),
      actionLabel: 'Get API key',
    },
    {
      id: 'publish',
      title: 'Publish to Production',
      description: `Publish ${workflow} with Publish changes at the top of the page, then switch your app to the Production key.`,
      status: status(state.hasProductionWorkflow),
    },
  ];
}

export function countCompletedSteps(steps: GetStartedStep[]): number {
  return steps.filter((step) => step.status === 'completed').length;
}
