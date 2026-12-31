import { LinkIcon } from '@/components/icons/link';
import { CopyPromptButton } from './copy-prompt-link';
import type { GoLivePrompt } from './get-started-prompts';
import { GoLiveIllustration } from './go-live-illustrations';

// The card's inner panel: white at the top, a light grey at the bottom, where the picture sits.
const PANEL_STYLE = {
  backgroundImage:
    'linear-gradient(0deg, rgba(200, 200, 200, 0.15) 0%, rgba(227, 227, 227, 0.256) 7.5%, rgba(238, 238, 238, 0.363) 15%, rgba(248, 248, 248, 0.575) 30%, rgb(255, 255, 255) 60%)',
} as const;

type GoLiveCardsProps = {
  prompts: GoLivePrompt[];
  onPromptCopied: (id: string) => void;
};

/** What to add once the first workflow is live. Each card gives a prompt for the user's coding agent. */
export function GoLiveCards({ prompts, onPromptCopied }: GoLiveCardsProps) {
  return (
    <section className="flex flex-col p-1">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <LinkIcon className="text-fg-muted size-4" aria-hidden />
        <h2 className="text-fg-muted text-code-label-xsmall-plus font-code uppercase leading-4 tracking-wider">
          After you go live
        </h2>
      </div>
      <ul className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        {prompts.map((item) => (
          <li key={item.id} className="bg-base border-base flex min-h-[280px] rounded-xl border p-2">
            <div
              className="relative flex min-w-0 flex-1 flex-col gap-3 overflow-hidden rounded-lg p-2"
              style={PANEL_STYLE}
            >
              <div className="flex flex-1 flex-col">
                <span className="text-fg-subtle text-label-xsmall-plus">{item.label}</span>
                <h3 className="text-fg-base text-label-medium-plus mt-3">{item.title}</h3>
                <p className="text-fg-subtle text-paragraph-xsmall mt-1 leading-4">{item.description}</p>
              </div>
              <GoLiveIllustration id={item.id} className="shrink-0 self-center" />
              <CopyPromptButton prompt={item.prompt} onCopied={() => onPromptCopied(item.id)} className="relative" />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
