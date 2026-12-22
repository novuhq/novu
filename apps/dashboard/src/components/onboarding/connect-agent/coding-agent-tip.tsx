import { buildOnboardingAgentPrompt } from '@novu/shared';
import { CopyPromptButton, OpenInAgentButton } from '@/components/onboarding/agent-setup/agent-prompt-card';
import { apiHostnameManager } from '@/utils/api-hostname-manager';

/**
 * The tip on the connect steps of the conversational agents path: the user's coding agent can connect the agent for
 * them. It offers the same Open in agent and Copy prompt as the agent setup screen, with the prompt that connects an
 * agent. The page already watches for an agent connected this way.
 */
export function CodingAgentTip() {
  // The API host of the selected region: the agent signs in and connects there.
  const prompt = buildOnboardingAgentPrompt(apiHostnameManager.getHostname());

  return (
    <div className="flex w-full max-w-[648px] flex-wrap items-center gap-1.5 rounded-xl border border-[#f2f5f8] bg-[#fbfbfb] p-1">
      <p className="min-w-0 flex-1 rounded-lg px-2 py-1 text-sm font-medium leading-5 tracking-[-0.084px] text-[#0e121b]">
        Let your coding agent connect it for you.
      </p>
      <div className="flex items-center gap-1.5">
        <OpenInAgentButton prompt={prompt} />
        <CopyPromptButton prompt={prompt} />
      </div>
    </div>
  );
}
