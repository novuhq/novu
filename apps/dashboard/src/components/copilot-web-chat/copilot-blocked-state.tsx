import { RiArrowRightSLine, RiCornerDownLeftLine } from 'react-icons/ri';
import { linkButtonVariants } from '@/components/primitives/button-link';
import { CopilotEmptyHero } from './copilot-empty-hero';

const BOOK_A_CALL_URL = 'https://cal.com/team/novu/intro?utm_campaign=copilot_cloud_only';

/**
 * Takes the conversation's place when the Copilot can't run at all, which is only on self-hosted Novu, and says why.
 * Copilot turned off in Organization settings blocks nothing: the workflow editor and the pages ask to turn it on.
 */
export function CopilotBlockedState() {
  const { root, icon } = linkButtonVariants({ variant: 'black', size: 'sm' });

  return (
    <div className="flex flex-1 flex-col overflow-y-auto px-4 pb-3 pt-4">
      <div className="my-auto flex flex-col items-center gap-3.5">
        <CopilotEmptyHero
          title="Copilot runs on Novu Cloud"
          body="It is not available in Community or self-hosted Novu. Your data stays on your servers."
        />
        <a
          href={BOOK_A_CALL_URL}
          target="_blank"
          rel="noreferrer"
          className={root({ class: 'text-label-xsmall-plus' })}
        >
          Book a call
          <RiArrowRightSLine className={icon()} aria-hidden />
        </a>
      </div>
    </div>
  );
}

/** The composer of a Copilot that can't run here: greyed out, saying why, and taking no input. */
export function CopilotBlockedComposer() {
  return (
    <div className="flex flex-col p-3 pt-0">
      <div className="flex flex-col rounded-md bg-subtle">
        <textarea
          disabled
          rows={2}
          aria-label="Message Copilot"
          placeholder="Available on Novu Cloud"
          className="w-full cursor-not-allowed resize-none bg-transparent px-3 pt-3 text-label-xsmall-plus outline-none placeholder:text-fg-muted placeholder:opacity-70"
        />
        <div className="flex justify-end p-1.5 opacity-40">
          <span aria-hidden className="flex size-6 items-center justify-center rounded-md text-fg-disabled">
            <RiCornerDownLeftLine className="size-4" />
          </span>
        </div>
      </div>
    </div>
  );
}
