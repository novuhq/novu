import { type MotionValue, useMotionValue } from 'motion/react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import {
  type CopilotPanelFrame,
  type CopilotPanelSize,
  type CopilotResizeEdge,
  getCopilotPanelMaxSize,
  resizeCopilotPanel,
} from './copilot-panel-layout';
import { readCopilotTopLimit } from './copilot-panel-store';

export const COPILOT_RESIZE_CURSOR: Record<CopilotResizeEdge, string> = {
  top: 'row-resize',
  left: 'col-resize',
  'top-left': 'nwse-resize',
};

type Gesture = {
  pointerId: number;
  edge: CopilotResizeEdge;
  startX: number;
  startY: number;
  size: CopilotPanelSize;
  max: CopilotPanelSize;
};

export type CopilotResizeHandleProps = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
};

export type CopilotPanelResize = {
  isResizing: boolean;
  /** The resized panel's size; only meaningful while `isResizing`. */
  width: MotionValue<number>;
  height: MotionValue<number>;
  getHandleProps: (edge: CopilotResizeEdge) => CopilotResizeHandleProps;
};

function setPageCursor(cursor: string | undefined) {
  const { style } = document.documentElement;
  style.cursor = cursor ?? '';
  style.userSelect = cursor ? 'none' : '';
}

/**
 * Resizes the panel from its top edge, left edge or top-left corner, as Linear's chat panel does, while its
 * bottom-right corner stays put. The pointer only moves motion values, so the thread does not re-render on every move;
 * `onResize` gets the size it was let go at.
 */
export function useCopilotPanelResize({
  frame,
  isShown,
  onResize,
}: {
  frame: CopilotPanelFrame;
  isShown: boolean;
  onResize: (size: CopilotPanelSize) => void;
}): CopilotPanelResize {
  const gestureRef = useRef<Gesture | undefined>(undefined);
  const [isResizing, setIsResizing] = useState(false);
  const width = useMotionValue(frame.width);
  const height = useMotionValue(frame.height);

  // A panel closed mid-resize (Escape, Cmd+J) takes its handles away before the pointer is released.
  useEffect(() => {
    if (isShown) return;

    if (gestureRef.current) setPageCursor(undefined);
    gestureRef.current = undefined;
    setIsResizing(false);
  }, [isShown]);

  useEffect(() => () => setPageCursor(undefined), []);

  const finish = (event: PointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;

    gestureRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    setPageCursor(undefined);
    onResize({ width: width.get(), height: height.get() });
    setIsResizing(false);
  };

  return {
    isResizing,
    width,
    height,
    getHandleProps: (edge) => ({
      onPointerDown: (event) => {
        if (event.button !== 0 || !event.isPrimary) return;

        // No text selection on the page while the handle is held.
        event.preventDefault();
        const viewport = { width: window.innerWidth, height: window.innerHeight };
        gestureRef.current = {
          pointerId: event.pointerId,
          edge,
          startX: event.clientX,
          startY: event.clientY,
          size: { width: frame.width, height: frame.height },
          max: getCopilotPanelMaxSize(viewport, frame, readCopilotTopLimit()),
        };
        width.set(frame.width);
        height.set(frame.height);
        // The pointer leaves the thin handle as soon as it moves, so the page keeps the cursor until it is let go.
        setPageCursor(COPILOT_RESIZE_CURSOR[edge]);
        event.currentTarget.setPointerCapture(event.pointerId);
        setIsResizing(true);
      },
      onPointerMove: (event) => {
        const gesture = gestureRef.current;
        if (!gesture || gesture.pointerId !== event.pointerId) return;

        const size = resizeCopilotPanel({
          size: gesture.size,
          edge: gesture.edge,
          dx: event.clientX - gesture.startX,
          dy: event.clientY - gesture.startY,
          max: gesture.max,
        });
        width.set(size.width);
        height.set(size.height);
      },
      onPointerUp: finish,
      onPointerCancel: finish,
    }),
  };
}
