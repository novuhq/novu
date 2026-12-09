export type CopilotPanelSize = { width: number; height: number };

/** How far a moved panel's bottom-right corner sits from the viewport's bottom-right corner. */
export type CopilotPanelOffset = { right: number; bottom: number };

/** What the user chose, kept across pages and reloads. No `offset` keeps the panel above the launcher. */
export type CopilotPanelLayout = { size: CopilotPanelSize; offset?: CopilotPanelOffset; isExpanded?: boolean };

export type CopilotViewport = { width: number; height: number };

/** Where the panel is drawn and how big, in viewport pixels from the bottom-right corner. */
export type CopilotPanelFrame = CopilotPanelSize & CopilotPanelOffset;

/** The handles Linear's chat panel has: it grows up and to the left, away from its bottom-right corner. */
export type CopilotResizeEdge = 'top' | 'left' | 'top-left';

export const COPILOT_PANEL_DEFAULT_SIZE: CopilotPanelSize = { width: 400, height: 600 };
// Linear's limits: at least 360×360, at most 600px wide and 80% of the window tall.
const MIN_SIZE: CopilotPanelSize = { width: 360, height: 360 };
const MAX_WIDTH = 600;
const MAX_HEIGHT_RATIO = 0.8;
/** Gap a panel keeps from the viewport's edges and from the top bar. */
const GAP = 8;
/** The dashboard's top bar (`HeaderNavigation`), for a page where it can't be measured. */
const TOP_BAR_HEIGHT = 48;
/** Above the launcher: 12px over its 38px pill at bottom-4. */
const ANCHORED_RIGHT = 16;
const ANCHORED_BOTTOM = 66;
/** Dropping a dragged panel this close to its spot above the launcher puts it back there. */
const SNAP_HOME_DISTANCE = 24;
/** An edge's zone, as a share of the room the panel moves in: let go 80% of the way across, it lands against the edge. */
const SNAP_EDGE_RATIO = 0.2;
/** How close a panel that started inside an edge's zone, such as one nudged off the edge, must be let go to land on it. */
const SNAP_EDGE_DISTANCE = 24;

const DEFAULT_LAYOUT: CopilotPanelLayout = { size: COPILOT_PANEL_DEFAULT_SIZE };

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.round(Math.max(Math.min(min, max), Math.min(value, max)));
}

/** The stored choice, or the default size above the launcher when nothing (or something unreadable) is stored. */
export function parseCopilotPanelLayout(raw: string | null | undefined): CopilotPanelLayout {
  if (!raw) return DEFAULT_LAYOUT;

  try {
    const value = JSON.parse(raw) as {
      size?: { width?: unknown; height?: unknown };
      offset?: { right?: unknown; bottom?: unknown };
      isExpanded?: unknown;
    } | null;
    const { width, height } = value?.size ?? {};
    const { right, bottom } = value?.offset ?? {};
    const size = isFiniteNumber(width) && isFiniteNumber(height) ? { width, height } : COPILOT_PANEL_DEFAULT_SIZE;
    const offset = isFiniteNumber(right) && isFiniteNumber(bottom) ? { right, bottom } : undefined;

    return { size, ...(offset && { offset }), ...(value?.isExpanded === true && { isExpanded: true }) };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

/**
 * The highest the panel's top edge goes: under the top bar's bottom edge, which banners above it (API key rotation,
 * usage notices) push down.
 */
export function getCopilotTopLimit(topBarBottom: number | undefined): number {
  return (topBarBottom ?? TOP_BAR_HEIGHT) + GAP;
}

/** Where the panel sits above the launcher, which rises over a sheet's footer. */
function getAnchoredOffset(sheetLift: number): CopilotPanelOffset {
  return { right: ANCHORED_RIGHT, bottom: ANCHORED_BOTTOM + sheetLift };
}

/** The largest the panel can be with its bottom-right corner here: Linear's limits, under the top bar. */
export function getCopilotPanelMaxSize(
  viewport: CopilotViewport,
  corner: CopilotPanelOffset,
  topLimit: number
): CopilotPanelSize {
  return {
    width: Math.max(0, Math.min(MAX_WIDTH, viewport.width - corner.right - GAP)),
    height: Math.max(0, Math.min(viewport.height * MAX_HEIGHT_RATIO, viewport.height - corner.bottom - topLimit)),
  };
}

function clampSize(size: CopilotPanelSize, max: CopilotPanelSize): CopilotPanelSize {
  return {
    width: clamp(size.width, MIN_SIZE.width, max.width),
    height: clamp(size.height, MIN_SIZE.height, max.height),
  };
}

/**
 * Where the panel shows at this window size. Above the launcher it keeps its corner and shrinks to fit; moved, it
 * keeps its size and slides back inside the window, and only shrinks when the window is smaller than the panel.
 */
export function resolveCopilotPanelFrame({
  layout,
  viewport,
  sheetLift,
  topLimit,
}: {
  layout: CopilotPanelLayout;
  viewport: CopilotViewport;
  sheetLift: number;
  topLimit: number;
}): CopilotPanelFrame {
  const corner = layout.offset ? { right: GAP, bottom: GAP } : getAnchoredOffset(sheetLift);
  const max = getCopilotPanelMaxSize(viewport, corner, topLimit);
  const { width, height } = layout.isExpanded ? max : clampSize(layout.size, max);

  if (!layout.offset) return { ...corner, width, height };

  return {
    right: clamp(layout.offset.right, GAP, viewport.width - width - GAP),
    bottom: clamp(layout.offset.bottom, GAP, viewport.height - height - topLimit),
    width,
    height,
  };
}

/** The size while a handle is dragged `dx`/`dy` pixels from where it was grabbed; the bottom-right corner stays put. */
export function resizeCopilotPanel({
  size,
  edge,
  dx,
  dy,
  max,
}: {
  size: CopilotPanelSize;
  edge: CopilotResizeEdge;
  dx: number;
  dy: number;
  max: CopilotPanelSize;
}): CopilotPanelSize {
  return clampSize(
    {
      width: edge === 'top' ? size.width : size.width - dx,
      height: edge === 'left' ? size.height : size.height - dy,
    },
    max
  );
}

/** Keeps a dragged panel inside the viewport and under the top bar; `left`/`top` are its top-left corner. */
export function clampCopilotPanelPosition(
  { left, top }: { left: number; top: number },
  { viewport, size, topLimit }: { viewport: CopilotViewport; size: CopilotPanelSize; topLimit: number }
): { left: number; top: number } {
  return {
    left: clamp(left, GAP, viewport.width - size.width - GAP),
    top: clamp(top, topLimit, viewport.height - size.height - GAP),
  };
}

/**
 * `position` moved onto `min` or `max`. A panel that started outside an edge's zone lands against the edge anywhere in
 * it; one that started inside only within `SNAP_EDGE_DISTANCE`, so a nudge off an edge holds. Near both edges it takes
 * the nearer, and with no room to move it stays where the drag put it.
 */
function snapToEdge(position: number, { start, min, max }: { start: number; min: number; max: number }): number {
  if (max <= min) return position;

  const zone = Math.max(SNAP_EDGE_DISTANCE, (max - min) * SNAP_EDGE_RATIO);
  const reach = (startGap: number) => (startGap > zone ? zone : SNAP_EDGE_DISTANCE);
  const fromMin = position - min;
  const fromMax = max - position;
  const isNearMin = fromMin <= reach(start - min);
  const isNearMax = fromMax <= reach(max - start);

  if (isNearMin && (!isNearMax || fromMin <= fromMax)) return min;
  if (isNearMax) return max;

  return position;
}

/**
 * Where a panel dragged from `start` was dropped, pulled against the edges it was let go near. No offset puts it back
 * on its spot above the launcher: it was dropped close to it, or into the bottom-right corner.
 */
export function getCopilotDroppedOffset({
  left,
  top,
  start,
  size,
  viewport,
  sheetLift,
  topLimit,
}: {
  left: number;
  top: number;
  start: { left: number; top: number };
  size: CopilotPanelSize;
  viewport: CopilotViewport;
  sheetLift: number;
  topLimit: number;
}): CopilotPanelOffset | undefined {
  const maxLeft = viewport.width - size.width - GAP;
  // Over a sheet the bottom edge rises like the launcher, clear of the sheet's footer.
  const maxTop = viewport.height - size.height - GAP - sheetLift;
  const snappedLeft = snapToEdge(left, { start: start.left, min: GAP, max: maxLeft });
  const snappedTop = snapToEdge(top, { start: start.top, min: topLimit, max: maxTop });
  const offset = {
    right: Math.round(viewport.width - snappedLeft - size.width),
    bottom: Math.round(viewport.height - snappedTop - size.height),
  };
  const home = getAnchoredOffset(sheetLift);
  const isInBottomRightCorner = snappedLeft === maxLeft && snappedTop === maxTop;
  const isNearHome =
    Math.abs(offset.right - home.right) <= SNAP_HOME_DISTANCE &&
    Math.abs(offset.bottom - home.bottom) <= SNAP_HOME_DISTANCE;

  return isInBottomRightCorner || isNearHome ? undefined : offset;
}

/**
 * The layout once a dragged panel is let go at `left`/`top`. It keeps the size it showed while dragged: a panel shrunk
 * to fit above the launcher would otherwise grow once it has room, and its top edge would jump. An expanded panel stays
 * expanded and keeps the size it collapses back to.
 */
export function getCopilotDroppedLayout({
  layout,
  frame,
  left,
  top,
  viewport,
  sheetLift,
  topLimit,
}: {
  layout: CopilotPanelLayout;
  frame: CopilotPanelFrame;
  left: number;
  top: number;
  viewport: CopilotViewport;
  sheetLift: number;
  topLimit: number;
}): CopilotPanelLayout {
  const shown = { width: frame.width, height: frame.height };
  const start = {
    left: viewport.width - frame.right - frame.width,
    top: viewport.height - frame.bottom - frame.height,
  };
  const offset = getCopilotDroppedOffset({ left, top, start, size: shown, viewport, sheetLift, topLimit });

  return { ...layout, ...(!layout.isExpanded && { size: shown }), offset };
}
