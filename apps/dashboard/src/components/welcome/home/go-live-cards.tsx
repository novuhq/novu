import { LinkIcon } from '@/components/icons/link';
import { CopyPromptButton } from './copy-prompt-link';
import type { GoLivePrompt } from './get-started-prompts';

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
      <ul className="mt-1 grid grid-cols-1 gap-2.5 md:grid-cols-3">
        {prompts.map((item) => (
          <li
            key={item.id}
            className="bg-base flex flex-col gap-4 rounded-xl p-2 shadow-[0px_0px_0px_1px_rgba(24,24,27,0.04),0px_1px_2px_0px_rgba(24,24,27,0.06),0px_0px_2px_0px_rgba(0,0,0,0.08)]"
          >
            <div className="flex flex-col px-2 pt-2">
              <span className="text-fg-subtle text-paragraph-xsmall">{item.label}</span>
              <h3 className="text-fg-base text-label-medium-plus mt-3">{item.title}</h3>
              <p className="text-fg-muted text-paragraph-xsmall mt-1 leading-4">{item.description}</p>
            </div>
            <CopyPromptButton prompt={item.prompt} onCopied={() => onPromptCopied(item.id)} className="mt-auto" />
          </li>
        ))}
      </ul>
    </section>
  );
}
