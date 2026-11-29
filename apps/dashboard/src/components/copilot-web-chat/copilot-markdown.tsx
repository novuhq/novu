import type { ComponentProps } from 'react';
import { RiArrowRightSLine } from 'react-icons/ri';
import { MessageResponse } from '@/components/ai-elements/message';
import { toSafeExternalUrl } from '@/utils/url';
import { CopilotExternalLink } from './copilot-external-link';
import { getCopilotLinkKind, isModifiedClick } from './copilot-web-chat-utils';
import { useCopilotLinkNavigate } from './use-copilot-link-navigate';

type MarkdownElementProps<T extends 'a' | 'details' | 'summary'> = ComponentProps<T> & { node?: unknown };

const LINK_CLASS_NAME = 'wrap-anywhere font-medium text-primary underline';

function CopilotMarkdownLink({ href, children }: MarkdownElementProps<'a'>) {
  const navigateInPlace = useCopilotLinkNavigate();
  const kind = getCopilotLinkKind(href, window.location.origin);
  const externalHref = kind === 'external' ? toSafeExternalUrl(href) : undefined;

  if (kind === 'dashboard' && href) {
    return (
      <a
        href={href}
        className={LINK_CLASS_NAME}
        onClick={(event) => {
          if (isModifiedClick(event)) return;

          event.preventDefault();
          navigateInPlace(href);
        }}
      >
        {children}
      </a>
    );
  }

  if (!externalHref) return <span>{children}</span>;

  return (
    <CopilotExternalLink href={externalHref} className={LINK_CLASS_NAME}>
      {children}
    </CopilotExternalLink>
  );
}

/** Collapsed until clicked, like the reasoning above the reply: a chevron row, then the content on a rule. */
function CopilotDetails({ children, node: _node, ...props }: MarkdownElementProps<'details'>) {
  return (
    <details
      {...props}
      className="group/details mb-2 [&>:not(summary)]:ml-[7px] [&>:not(summary)]:mt-1 [&>:not(summary)]:border-l [&>:not(summary)]:border-stroke-soft [&>:not(summary)]:pl-2.5 [&>:not(summary)]:text-text-sub"
    >
      {children}
    </details>
  );
}

function CopilotDetailsSummary({ children, node: _node, ...props }: MarkdownElementProps<'summary'>) {
  return (
    <summary
      {...props}
      className="flex w-fit cursor-pointer list-none items-center gap-1 text-text-soft hover:text-text-sub [&::-webkit-details-marker]:hidden"
    >
      <RiArrowRightSLine className="size-3.5 shrink-0 transition-transform group-open/details:rotate-90" aria-hidden />
      {children}
    </summary>
  );
}

const COPILOT_MARKDOWN_COMPONENTS = {
  a: CopilotMarkdownLink,
  details: CopilotDetails,
  summary: CopilotDetailsSummary,
};

/** The Copilot's reply text as markdown, with its links and collapsed blocks. */
export function CopilotMarkdown({ children }: { children: string }) {
  return <MessageResponse components={COPILOT_MARKDOWN_COMPONENTS}>{children}</MessageResponse>;
}
