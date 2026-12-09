import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type RefObject, useEffect, useRef } from 'react';
import {
  RiAddLine,
  RiCloseLine,
  RiCollapseDiagonalLine,
  RiExpandDiagonalLine,
  RiHistoryLine,
  RiSubtractLine,
} from 'react-icons/ri';
import { BroomSparkle } from '@/components/icons/broom-sparkle';
import { cn } from '@/utils/ui';
import { CopilotLauncher } from './copilot-launcher';
import { useCopilotPageView } from './copilot-page-view-store';
import {
  type CopilotPanelFrame,
  type CopilotPanelLayout,
  type CopilotResizeEdge,
  getCopilotDroppedLayout,
  resolveCopilotPanelFrame,
} from './copilot-panel-layout';
import {
  setCopilotPanelLayout,
  useCopilotPanelLayout,
  useCopilotTopLimit,
  useCopilotViewport,
} from './copilot-panel-store';
import { getCopilotPopoverTitle } from './copilot-popover-title';
import { COPILOT_SURFACE_PROPS, isInCopilotSurface } from './copilot-surface';
import { CopilotThreadPanel } from './copilot-thread-panel';
import { useCopilotWebChat } from './copilot-web-chat-context';
import { COPILOT_POPOVER_ID, COPILOT_SHEET_LIFT_PX } from './copilot-web-chat-utils';
import { type CopilotPanelDrag, useCopilotPanelDrag } from './use-copilot-panel-drag';
import { COPILOT_RESIZE_CURSOR, type CopilotPanelResize, useCopilotPanelResize } from './use-copilot-panel-resize';
import { useModalDialogOpen } from './use-modal-dialog-open';

// Mirrors the Popover primitive: fade, zoom from 95% and an 8px rise, growing out of the launcher.
const POPOVER_HIDDEN = { opacity: 0, scale: 0.95, y: 8 };
const POPOVER_SHOWN = { opacity: 1, scale: 1, y: 0 };
const REDUCED_HIDDEN = { opacity: 0 };
const REDUCED_SHOWN = { opacity: 1 };
const POPOVER_TRANSITION = { duration: 0.15, ease: 'easeOut' } as const;

// Expanding, a window resize or a page clamping the panel animates it. Over a sheet it rises with the launcher, clear
// of the sheet's footer, with the sheet's 500ms slide-in. Off while the pointer moves it, so it never lags behind.
const FRAME_TRANSITION =
  '[transition:right_200ms_ease-out,bottom_500ms_ease-in-out,width_200ms_ease-out,height_200ms_ease-out] motion-reduce:transition-none';
// A moved panel doesn't rise with the launcher, so it slides both ways at once, as when a drop pulls it against an edge.
const MOVED_FRAME_TRANSITION =
  '[transition:right_200ms_ease-out,bottom_200ms_ease-out,width_200ms_ease-out,height_200ms_ease-out] motion-reduce:transition-none';

// Where the handles sit, as in Linear's chat panel: 11px strips centered on the top and left borders, and an 18px
// square on the top-left corner above both.
const RESIZE_HANDLE_CLASS: Record<CopilotResizeEdge, string> = {
  top: '-top-1.5 inset-x-0 h-[11px]',
  left: '-left-1.5 inset-y-0 w-[11px]',
  'top-left': '-left-1.5 -top-1.5 z-10 size-[18px]',
};

type PanelStyle = React.ComponentProps<typeof motion.div>['style'];

// Every style sets all four edges: motion writes the dragged `left`/`top` straight to the element, so an edge a style
// left out would keep the value the drag ended on.
function getPanelStyle({
  frame,
  drag,
  resize,
}: {
  frame: CopilotPanelFrame;
  drag: CopilotPanelDrag;
  resize: CopilotPanelResize;
}): PanelStyle {
  if (drag.isDragging) {
    const { top, left, right, bottom } = drag;

    return { top, left, right, bottom, width: frame.width, height: frame.height };
  }

  const size = resize.isResizing ? { width: resize.width, height: resize.height } : frame;

  return {
    top: 'auto',
    left: 'auto',
    right: frame.right,
    bottom: frame.bottom,
    width: size.width,
    height: size.height,
  };
}

function HeaderButton({
  label,
  onClick,
  disabled,
  isPressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** For a toggle: whether what it shows is open. */
  isPressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={isPressed}
      className={cn(
        'flex size-6 cursor-pointer items-center justify-center rounded-md text-text-soft hover:bg-bg-soft hover:text-text-strong disabled:pointer-events-none disabled:opacity-40',
        isPressed && 'bg-bg-soft text-text-strong'
      )}
    >
      {children}
    </button>
  );
}

function CopilotPopover({
  panelRef,
  layout,
  frame,
  drag,
  resize,
  isOverSheet,
  isShown,
}: {
  panelRef: RefObject<HTMLDivElement | null>;
  layout: CopilotPanelLayout;
  frame: CopilotPanelFrame;
  drag: CopilotPanelDrag;
  resize: CopilotPanelResize;
  isOverSheet: boolean;
  isShown: boolean;
}) {
  const { isAvailable, close, chat, startNewConversation, isBusy, isHistoryOpen, openHistory, closeHistory } =
    useCopilotWebChat();
  const title = isHistoryOpen ? 'Chats' : getCopilotPopoverTitle(chat);
  // Back under a modal dialog opened over the sheet, which dims and blocks everything else.
  const isModalDialogOpen = useModalDialogOpen();
  const shouldReduceMotion = useReducedMotion();
  const startsNewChatOnExitRef = useRef(false);
  const isMoving = drag.isDragging || resize.isResizing;

  // As in Linear: minimizing keeps the conversation for the launcher to bring back, closing leaves it in the history and
  // the next open starts a new chat. A busy conversation is only minimized; the run can't be left halfway, nor a sent
  // message or review click whose run hasn't started yet.
  const closeConversation = () => {
    startsNewChatOnExitRef.current = !isBusy;
    close();
  };

  return (
    <AnimatePresence
      onExitComplete={() => {
        if (!startsNewChatOnExitRef.current) return;

        startsNewChatOnExitRef.current = false;
        startNewConversation();
      }}
    >
      {isShown && (
        <motion.div
          ref={panelRef}
          id={COPILOT_POPOVER_ID}
          {...COPILOT_SURFACE_PROPS}
          role="dialog"
          aria-label="Novu Copilot"
          initial={shouldReduceMotion ? REDUCED_HIDDEN : POPOVER_HIDDEN}
          animate={shouldReduceMotion ? REDUCED_SHOWN : POPOVER_SHOWN}
          exit={shouldReduceMotion ? REDUCED_HIDDEN : POPOVER_HIDDEN}
          transition={POPOVER_TRANSITION}
          style={getPanelStyle({ frame, drag, resize })}
          className={cn(
            'fixed origin-bottom-right rounded-xl border border-stroke-soft bg-bg-white shadow-[0_2px_4px_rgba(15,18,26,0.04),0_12px_32px_-8px_rgba(15,18,26,0.08)]',
            !isMoving && (layout.offset ? MOVED_FRAME_TRANSITION : FRAME_TRANSITION),
            isOverSheet && !isModalDialogOpen ? 'z-[51]' : 'z-40'
          )}
        >
          <div className="flex size-full flex-col overflow-hidden rounded-[inherit]">
            <div
              {...drag.handleProps}
              className={cn(
                'flex h-11 shrink-0 touch-none select-none items-center gap-2 border-b border-stroke-soft bg-bg-weak pl-3.5 pr-2',
                drag.isDragging ? 'cursor-grabbing' : 'cursor-grab'
              )}
            >
              <BroomSparkle className="size-4 shrink-0" isAnimating={isBusy} />
              <span className="min-w-0 flex-1 truncate text-label-sm text-text-sub">{title}</span>
              <HeaderButton
                label="Chat history"
                disabled={!isAvailable}
                isPressed={isHistoryOpen}
                onClick={isHistoryOpen ? closeHistory : openHistory}
              >
                <RiHistoryLine className="size-3.5" />
              </HeaderButton>
              <HeaderButton
                label="New chat"
                disabled={!isAvailable || !!chat?.isRunning}
                onClick={startNewConversation}
              >
                <RiAddLine className="size-3.5" />
              </HeaderButton>
              <HeaderButton label="Minimize" onClick={close}>
                <RiSubtractLine className="size-3.5" />
              </HeaderButton>
              <HeaderButton
                label={layout.isExpanded ? 'Collapse' : 'Expand'}
                onClick={() => setCopilotPanelLayout({ ...layout, isExpanded: !layout.isExpanded })}
              >
                {layout.isExpanded ? (
                  <RiCollapseDiagonalLine className="size-3.5" />
                ) : (
                  <RiExpandDiagonalLine className="size-3.5" />
                )}
              </HeaderButton>
              <HeaderButton label="Close" onClick={closeConversation}>
                <RiCloseLine className="size-3.5" />
              </HeaderButton>
            </div>
            <CopilotThreadPanel />
          </div>
          {(['top', 'left', 'top-left'] as const).map((edge) => (
            <div
              key={edge}
              aria-hidden
              {...resize.getHandleProps(edge)}
              style={{ cursor: COPILOT_RESIZE_CURSOR[edge] }}
              className={cn('absolute touch-none', RESIZE_HANDLE_CLASS[edge])}
            />
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * The launcher hands the focus back when the popover closes. While a page hides it, nothing would, so the focus goes
 * back to the last thing focused outside the Copilot (e.g. a field in the setup drawer). It is tracked as the focus
 * moves rather than read when the popover opens, since the composer can take the focus before that.
 */
function useRestoreFocusWhileLauncherHidden(isOpen: boolean, isLauncherHidden: boolean) {
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(isOpen);

  useEffect(() => {
    if (!isLauncherHidden) return;

    const remember = (element: Element | EventTarget | null) => {
      if (!(element instanceof HTMLElement) || element === document.body) return;
      // The launcher shows as the minimize button while the popover is open; neither is a place to return to.
      if (isInCopilotSurface(element)) return;
      returnFocusRef.current = element;
    };
    const trackFocus = (event: FocusEvent) => remember(event.target);

    remember(document.activeElement);
    document.addEventListener('focusin', trackFocus);

    return () => document.removeEventListener('focusin', trackFocus);
  }, [isLauncherHidden]);

  useEffect(() => {
    if (wasOpenRef.current && !isOpen && isLauncherHidden) {
      const focused = document.activeElement;
      const isFocusLeaving =
        !focused || focused === document.body || !!document.getElementById(COPILOT_POPOVER_ID)?.contains(focused);
      if (isFocusLeaving && returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
    }

    wasOpenRef.current = isOpen;
  }, [isOpen, isLauncherHidden]);
}

/** Shows the launcher/popover only once a page registered its context: the canvas or step editor, or a Copilot page. */
export function CopilotPopoverMount() {
  const { pageContext, isOpen, isCloudOnly, canAsk } = useCopilotWebChat();
  const panelRef = useRef<HTMLDivElement>(null);
  const layout = useCopilotPanelLayout();
  const viewport = useCopilotViewport();
  // Above a sheet (z-50) and its overlay, with the launcher, as the design shows it.
  const pageView = useCopilotPageView();
  const isOverSheet = !!pageView?.overSheet;
  // Once open, the launcher is the panel's minimize button, so it only hides while the panel is closed.
  const isLauncherHidden = !!pageView?.hideLauncher && !isOpen;
  useRestoreFocusWhileLauncherHidden(isOpen, !!pageView?.hideLauncher);
  const sheetLift = isOverSheet ? COPILOT_SHEET_LIFT_PX : 0;
  const topLimit = useCopilotTopLimit();
  const frame = resolveCopilotPanelFrame({ layout, viewport, sheetLift, topLimit });
  // A Copilot that is off still opens: to say it runs on Novu Cloud, or on a page to take questions while it is off.
  const isShown = isOpen && (canAsk || isCloudOnly);
  const drag = useCopilotPanelDrag({
    panelRef,
    isShown,
    onDrop: ({ left, top }) =>
      setCopilotPanelLayout(getCopilotDroppedLayout({ layout, frame, left, top, viewport, sheetLift, topLimit })),
  });
  // Resizing sets a size of its own, so an expanded panel stops being expanded.
  const resize = useCopilotPanelResize({
    frame,
    isShown,
    onResize: (size) => setCopilotPanelLayout({ ...layout, size, isExpanded: false }),
  });

  if (!pageContext?.workflowId && !pageContext?.page) return null;

  return (
    <>
      {/* The panel grows out of the launcher only while it sits above it; moved elsewhere, the launcher steps aside. */}
      {!isLauncherHidden && <CopilotLauncher isHiddenWhileOpen={drag.isDragging || !!layout.offset} />}
      <CopilotPopover
        panelRef={panelRef}
        layout={layout}
        frame={frame}
        drag={drag}
        resize={resize}
        isOverSheet={isOverSheet}
        isShown={isShown}
      />
    </>
  );
}
