import { type MotionValue, useMotionValue } from 'motion/react';
import { type PointerEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { type CopilotPanelSize, clampCopilotPanelPosition } from './copilot-panel-layout';
import { readCopilotTopLimit } from './copilot-panel-store';

// A press that moves less than this is a click on the header, not a drag.
const DRAG_THRESHOLD_PX = 4;

type Gesture = {
  pointerId: number;
  startX: number;
  startY: number;
  /** Where the pointer holds the panel, from its top-left corner, so the panel does not jump to the pointer. */
  grabX: number;
  grabY: number;
  size: CopilotPanelSize;
  topLimit: number;
  isDragging: boolean;
};

export type CopilotPanelDragHandleProps = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
};

export type CopilotPanelDrop = { left: number; top: number; size: CopilotPanelSize };

export type CopilotPanelDrag = {
  isDragging: boolean;
  /** The dragged panel's edges; only meaningful while `isDragging`. */
  left: MotionValue<number>;
  top: MotionValue<number>;
  right: MotionValue<number>;
  bottom: MotionValue<number>;
  handleProps: CopilotPanelDragHandleProps;
};

/**
 * Drags the panel by its header, anywhere under the top bar. The pointer only moves motion values, so the thread does
 * not re-render while the panel moves; `onDrop` gets where it was let go.
 */
export function useCopilotPanelDrag({
  panelRef,
  isShown,
  onDrop,
}: {
  panelRef: RefObject<HTMLElement | null>;
  /** A panel closed mid-drag (Escape, Cmd+J) takes its header away before the pointer is released. */
  isShown: boolean;
  onDrop: (drop: CopilotPanelDrop) => void;
}): CopilotPanelDrag {
  const gestureRef = useRef<Gesture | undefined>(undefined);
  const [isDragging, setIsDragging] = useState(false);
  const left = useMotionValue(0);
  const top = useMotionValue(0);
  const right = useMotionValue(0);
  const bottom = useMotionValue(0);

  useEffect(() => {
    if (isShown) return;

    gestureRef.current = undefined;
    setIsDragging(false);
  }, [isShown]);

  // A cancelled drag (the window lost the pointer) also leaves the panel where it was last seen.
  const finish = (event: PointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    gestureRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (!gesture.isDragging) return;

    onDrop({ left: left.get(), top: top.get(), size: gesture.size });
    setIsDragging(false);
  };

  return {
    isDragging,
    left,
    top,
    right,
    bottom,
    handleProps: {
      onPointerDown: (event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        if (event.target instanceof Element && event.target.closest('button')) return;

        const rect = panelRef.current?.getBoundingClientRect();
        if (!rect) return;

        gestureRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          grabX: event.clientX - rect.left,
          grabY: event.clientY - rect.top,
          size: { width: rect.width, height: rect.height },
          topLimit: readCopilotTopLimit(),
          isDragging: false,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event) => {
        const gesture = gestureRef.current;
        if (!gesture || gesture.pointerId !== event.pointerId) return;

        if (
          !gesture.isDragging &&
          Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < DRAG_THRESHOLD_PX
        ) {
          return;
        }

        const viewport = { width: window.innerWidth, height: window.innerHeight };
        const position = clampCopilotPanelPosition(
          { left: event.clientX - gesture.grabX, top: event.clientY - gesture.grabY },
          { viewport, size: gesture.size, topLimit: gesture.topLimit }
        );
        left.set(position.left);
        top.set(position.top);
        // The right and bottom edges follow too: the panel is placed by them once it is let go, and their transition
        // would otherwise slide it back from where the drag began.
        right.set(viewport.width - position.left - gesture.size.width);
        bottom.set(viewport.height - position.top - gesture.size.height);

        if (gesture.isDragging) return;

        gesture.isDragging = true;
        setIsDragging(true);
      },
      onPointerUp: finish,
      onPointerCancel: finish,
    },
  };
}
