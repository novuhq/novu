import { useEffect, useRef, useState } from 'react';
import { RiCheckLine } from 'react-icons/ri';
import { BroomSparkle } from '@/components/icons/broom-sparkle';
import { Button } from '@/components/primitives/button';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { getCopilotOrganizationName } from '@/components/settings/copilot-settings-utils';
import { useAuth } from '@/context/auth/hooks';
import { useCopilotAdminCount, useCopilotPreviousUse } from '@/hooks/use-copilot-settings';
import { cn } from '@/utils/ui';
import {
  type CopilotOptInThread,
  formatCopilotAdminCount,
  getCopilotEnabledStep,
  getCopilotOffNotice,
  getCopilotRequestLink,
} from './copilot-opt-in';
import { CopilotUserBubble } from './copilot-thread-parts';
import { CopilotTurnSteps } from './copilot-turn-steps';
import { COPILOT_RAISED_SURFACE_SHADOW } from './copilot-web-chat-utils';

const COPIED_MS = 2000;

/** Copies the link to the Copilot settings for an admin, and says so on the button for a moment. */
function CopyRequestLinkButton() {
  const [isCopied, setIsCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(getCopilotRequestLink(window.location.origin));
    } catch {
      showErrorToast('Couldn’t copy the link. Try again.');

      return;
    }

    setIsCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setIsCopied(false), COPIED_MS);
  };

  return (
    <Button
      type="button"
      size="2xs"
      variant="secondary"
      mode="outline"
      leadingIcon={isCopied ? RiCheckLine : undefined}
      onClick={() => void copy()}
    >
      {isCopied ? 'Link copied' : 'Copy request link'}
    </Button>
  );
}

function AdminFooter({ onEnable, onDismiss }: { onEnable: () => void; onDismiss: () => void }) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate text-label-xs text-text-soft">Admins and Owners</span>
      <Button type="button" size="2xs" variant="secondary" mode="outline" onClick={onDismiss}>
        Not now
      </Button>
      <Button type="button" size="2xs" variant="secondary" mode="filled" onClick={onEnable}>
        Enable Copilot
      </Button>
    </>
  );
}

function MemberFooter() {
  // Without a count to trust (loading or failed), the line only says who can.
  const { data: adminCount } = useCopilotAdminCount();

  return (
    <>
      <span className="min-w-0 flex-1 truncate text-label-xs text-text-soft">
        {formatCopilotAdminCount(adminCount)}
      </span>
      <CopyRequestLinkButton />
    </>
  );
}

/**
 * Asks to turn Copilot on, under a question asked on a page while it is off. Admins and Owners enable it from here;
 * other members copy a link to send one of them.
 */
function CopilotOptInCard({
  organizationName,
  canChange,
  onEnable,
  onDismiss,
}: {
  organizationName: string;
  canChange: boolean;
  onEnable: () => void;
  onDismiss: () => void;
}) {
  const body = canChange
    ? `Copilot needs to read ${organizationName}’s data to answer this. Enable it once for everyone in ${organizationName}.`
    : `Copilot is off for ${organizationName}. An Admin or Owner can enable it for everyone.`;

  return (
    <section
      aria-label="Copilot is off"
      className="flex flex-col rounded-[10px] border border-stroke-white bg-bg-weak p-1"
    >
      <div className="flex items-center gap-1.5 px-2 py-1.5 font-code text-code-xs uppercase">
        <BroomSparkle className="size-3.5 shrink-0" aria-hidden />
        <span className="shrink-0 text-text-sub">Novu Copilot</span>
        <span className="min-w-0 flex-1 truncate text-right text-text-soft">Off for {organizationName}</span>
      </div>
      <div className={cn('rounded-md bg-bg-white p-3', COPILOT_RAISED_SURFACE_SHADOW)}>
        <p className="text-xs leading-4 text-text-strong">{body}</p>
      </div>
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        {canChange ? <AdminFooter onEnable={onEnable} onDismiss={onDismiss} /> : <MemberFooter />}
      </div>
    </section>
  );
}

/**
 * The workflow editor's empty Copilot while Copilot is off says so before the first question, and tells members who
 * chatted with the previous Copilot that it changed. It waits for that answer, so the heading never appears late.
 */
export function CopilotOffNotice({ canChange }: { canChange: boolean }) {
  const { currentOrganization } = useAuth();
  const { data: hasUsedPreviousCopilot, isLoading } = useCopilotPreviousUse({ enabled: true });

  if (isLoading) return null;

  const { title, body } = getCopilotOffNotice({
    organizationName: getCopilotOrganizationName(currentOrganization?.name),
    canChange,
    hasUsedPreviousCopilot: !!hasUsedPreviousCopilot,
  });

  return (
    <div role="note" className="flex items-start gap-2 rounded-lg border border-stroke-soft bg-bg-weak p-3">
      <BroomSparkle className="mt-0.5 size-3.5 shrink-0 text-text-sub" aria-hidden />
      <div className="flex flex-col gap-0.5">
        {title && <span className="text-label-xs font-medium text-text-strong">{title}</span>}
        <span className="text-label-xs text-text-sub">{body}</span>
      </div>
    </div>
  );
}

/**
 * The thread of a page while Copilot is off: the questions asked, none of them sent, and under the newest one the card
 * that asks to turn Copilot on. Once an admin approves, the card gives way to the "Copilot enabled" step until the chat,
 * which connects to send the question once the save lands, shows it.
 */
export function CopilotOptInThreadView({
  thread,
  canChange,
  onEnable,
  onDismiss,
}: {
  thread: CopilotOptInThread;
  canChange: boolean;
  onEnable: () => void;
  onDismiss: () => void;
}) {
  const { currentOrganization } = useAuth();
  const organizationName = getCopilotOrganizationName(currentOrganization?.name);
  const scrollRef = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new question or a change of its card scrolls to the end
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [thread]);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} className="flex h-full flex-col gap-4 overflow-y-auto px-4 pb-4 pt-6">
        {thread.questions.map((question, index) => (
          // Questions are only added at the end and the same one can be asked twice, so the position names each one.
          <CopilotUserBubble key={index} text={question} />
        ))}
        {thread.held === 'released' || thread.held === 'sending' ? (
          // The same checklist the question's turn starts with once the chat has it.
          <CopilotTurnSteps
            steps={[]}
            isWorking
            activeLabel={thread.held === 'released' ? 'Connecting…' : 'Working…'}
            leadingStep={getCopilotEnabledStep(organizationName)}
          />
        ) : (
          thread.held && (
            <CopilotOptInCard
              organizationName={organizationName}
              canChange={canChange}
              onEnable={onEnable}
              onDismiss={onDismiss}
            />
          )
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-bg-white to-transparent" />
    </div>
  );
}
