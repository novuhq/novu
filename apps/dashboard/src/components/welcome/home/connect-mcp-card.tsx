import { RiArrowRightSLine, RiPlugLine } from 'react-icons/ri';
import { CODING_AGENTS } from '../../onboarding/agent-setup/coding-agents';
import { Button } from '../../primitives/button';
import { CopyButton } from '../../primitives/copy-button';

const CARD_SHADOW =
  'shadow-[0px_0px_0px_1px_rgba(25,28,33,0.04),0px_1px_2px_0px_rgba(25,28,33,0.06),0px_0px_2px_0px_rgba(0,0,0,0.08)]';

/** Where each coding agent sits on the arcs around the Novu logo, in percent of the picture. */
const AGENT_POSITIONS = [
  { left: '22%', top: '46%' },
  { left: '39%', top: '16%' },
  { left: '61%', top: '16%' },
  { left: '78%', top: '46%' },
];

function McpPicture() {
  return (
    <div className="relative h-[188px] w-full overflow-hidden" aria-hidden>
      {[330, 230, 130].map((size) => (
        <div
          key={size}
          className="border-stroke-soft absolute left-1/2 rounded-full border"
          style={{ width: size, height: size, top: 188 - size / 2 - 30, marginLeft: -size / 2 }}
        />
      ))}
      {CODING_AGENTS.slice(0, AGENT_POSITIONS.length).map((agent, index) => (
        <div
          key={agent.id}
          className={`bg-bg-white absolute flex size-10 -translate-x-1/2 items-center justify-center rounded-xl ${CARD_SHADOW}`}
          style={AGENT_POSITIONS[index]}
        >
          <img src={agent.icon} alt="" className="size-5" />
        </div>
      ))}
      <div
        className={`bg-bg-white absolute bottom-5 left-1/2 flex size-14 -translate-x-1/2 items-center justify-center rounded-2xl ${CARD_SHADOW}`}
      >
        <img src="/images/novu.svg" alt="" className="size-8" />
      </div>
    </div>
  );
}

type ConnectMcpCardProps = {
  /** The prompt that has a coding agent connect the Novu MCP server. */
  prompt: string;
  /** Opens the docs page that shows how to connect each MCP client. */
  onOpenDocs: () => void;
  onPromptCopied: () => void;
};

/** Surfaces the Novu MCP: the docs explain how to connect each client, and the prompt has a coding agent do it. */
export function ConnectMcpCard({ prompt, onOpenDocs, onPromptCopied }: ConnectMcpCardProps) {
  return (
    <div className="flex flex-col rounded-[10px] p-1">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <RiPlugLine className="text-text-soft size-4" aria-hidden />
        <h2 className="text-text-soft text-code-xs font-code font-medium uppercase leading-4 tracking-wider">
          Connect Novu MCP
        </h2>
      </div>
      <div className={`bg-bg-white flex flex-col rounded-md ${CARD_SHADOW}`}>
        <McpPicture />
        <p className="text-text-soft text-paragraph-xs border-stroke-soft border-t px-3 pt-3">
          Let your coding agent create and edit your workflows for you.
        </p>
        <div className="flex items-center gap-1.5 p-3">
          <Button
            variant="secondary"
            mode="outline"
            size="xs"
            className="flex-1"
            trailingIcon={RiArrowRightSLine}
            onClick={onOpenDocs}
          >
            Connect agent
          </Button>
          <CopyButton
            valueToCopy={prompt}
            size="xs"
            ariaLabel="Copy the prompt that connects the Novu MCP"
            onCopySuccess={onPromptCopied}
            className="border-stroke-soft size-8 rounded-lg border"
          />
        </div>
      </div>
    </div>
  );
}
