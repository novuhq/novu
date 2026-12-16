import { PrebuiltPromptBanner } from '@/components/onboarding/connect-agent/prebuilt-prompt-banner';
import { CodeBlock } from '@/components/primitives/code-block';
import {
  APPLICATION_IDENTIFIER_PLACEHOLDER,
  buildConnectButtonPrompt,
  buildConnectButtonSnippet,
  type ConnectButton,
  NOVU_REACT_PACKAGE,
} from '@/utils/connect-button-setup';
import type { WhatsNextConfigContext, WhatsNextStep } from './whats-next-types';

type ConnectButtonStepsOptions = {
  button: ConnectButton;
  connectLabel: string;
  /** What the button does, after its name. */
  buttonDescription: string;
  promptSource: string;
  sectionLabel?: string;
};

/** The "install @novu/react" and "add the Connect button" steps every chat provider's guide ends with. */
export function connectButtonSteps(
  { agent, integrationLink, applicationIdentifier, auth }: WhatsNextConfigContext,
  { button, connectLabel, buttonDescription, promptSource, sectionLabel }: ConnectButtonStepsOptions
): WhatsNextStep[] {
  const options = {
    integrationIdentifier: integrationLink.integration.identifier,
    applicationIdentifier: applicationIdentifier || APPLICATION_IDENTIFIER_PLACEHOLDER,
    auth,
    agentName: agent.name,
    labels: { connect: connectLabel, connected: `Connected to ${button.providerName}` },
  };

  return [
    {
      sectionLabel,
      title: (
        <span className="flex flex-wrap items-center gap-1.5">
          <span>Install</span>
          <code className="bg-bg-weak text-text-strong rounded px-1.5 py-0.5 font-code text-[12px]">
            {NOVU_REACT_PACKAGE}
          </code>
        </span>
      ),
      description: `The NPM package ${NOVU_REACT_PACKAGE} SDK to integrate Novu components in your application.`,
      headerSlot: <PrebuiltPromptBanner prompt={buildConnectButtonPrompt(button, options)} source={promptSource} />,
      fullWidthContent: (
        <div className="pt-3">
          <CodeBlock code={`npm install ${NOVU_REACT_PACKAGE}`} language="shell" title="Terminal" />
        </div>
      ),
    },
    {
      title: `Add ${button.providerName} connect button to your application`,
      description: `${button.component} is a pre-built UI component in the ${NOVU_REACT_PACKAGE} SDK that ${buttonDescription}.`,
      fullWidthContent: (
        <div className="pt-3">
          <CodeBlock code={buildConnectButtonSnippet(button, options)} language="tsx" title="main.tsx" />
        </div>
      ),
    },
  ];
}
