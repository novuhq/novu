import { describe, expect, it } from 'vitest';
import {
  COPILOT_PANEL_DEFAULT_SIZE,
  clampCopilotPanelPosition,
  getCopilotDroppedLayout,
  getCopilotDroppedOffset,
  getCopilotPanelMaxSize,
  getCopilotTopLimit,
  parseCopilotPanelLayout,
  resizeCopilotPanel,
  resolveCopilotPanelFrame,
} from './copilot-panel-layout';

const wide = { width: 1440, height: 900 };
const short = { width: 1024, height: 700 };
const defaultLayout = { size: COPILOT_PANEL_DEFAULT_SIZE };
// Under the 48px top bar, with an 8px gap.
const topLimit = getCopilotTopLimit(48);
// A banner above the top bar (API key rotation, usage notice) pushes its bottom edge down to 88px.
const belowBanner = getCopilotTopLimit(88);

describe('getCopilotTopLimit', () => {
  it('keeps the gap under the measured top bar, or under a 48px one on a page without it', () => {
    expect(getCopilotTopLimit(88)).toBe(96);
    expect(getCopilotTopLimit(undefined)).toBe(56);
  });
});

describe('parseCopilotPanelLayout', () => {
  it('uses the default size above the launcher when nothing usable is stored', () => {
    expect(parseCopilotPanelLayout(null)).toEqual(defaultLayout);
    expect(parseCopilotPanelLayout('')).toEqual(defaultLayout);
    expect(parseCopilotPanelLayout('not json')).toEqual(defaultLayout);
    expect(parseCopilotPanelLayout('null')).toEqual(defaultLayout);
    expect(parseCopilotPanelLayout(JSON.stringify({ position: { left: 1, top: 2 } }))).toEqual(defaultLayout);
  });

  it('reads a stored size, offset and expanded state', () => {
    const stored = { size: { width: 480, height: 520 }, offset: { right: 120, bottom: 40 }, isExpanded: true };

    expect(parseCopilotPanelLayout(JSON.stringify(stored))).toEqual(stored);
  });

  it('drops parts that are not numbers', () => {
    expect(
      parseCopilotPanelLayout(JSON.stringify({ size: { width: '480', height: 520 }, offset: { right: 10 } }))
    ).toEqual(defaultLayout);
  });
});

describe('resolveCopilotPanelFrame', () => {
  it('sits above the launcher at 400×600 by default', () => {
    expect(resolveCopilotPanelFrame({ layout: defaultLayout, viewport: wide, sheetLift: 0, topLimit })).toEqual({
      right: 16,
      bottom: 66,
      width: 400,
      height: 600,
    });
  });

  it('rises with the launcher over a sheet', () => {
    expect(resolveCopilotPanelFrame({ layout: defaultLayout, viewport: wide, sheetLift: 57, topLimit }).bottom).toBe(
      123
    );
  });

  it('shrinks to stay under the top bar and within 80% of a short window', () => {
    // 80% of 700 is 560; under the top bar there would be 700 - 66 - 56 = 578.
    expect(resolveCopilotPanelFrame({ layout: defaultLayout, viewport: short, sheetLift: 0, topLimit }).height).toBe(
      560
    );
    // Over a sheet the launcher is higher: 700 - 123 - 56 = 521.
    expect(resolveCopilotPanelFrame({ layout: defaultLayout, viewport: short, sheetLift: 57, topLimit }).height).toBe(
      521
    );
  });

  it('stays under a top bar that a banner pushed down', () => {
    // 700 - 66 - 96 = 538.
    expect(
      resolveCopilotPanelFrame({ layout: defaultLayout, viewport: short, sheetLift: 0, topLimit: belowBanner }).height
    ).toBe(538);
  });

  it('keeps a stored size within Linear’s limits', () => {
    const tiny = { size: { width: 100, height: 100 } };
    const huge = { size: { width: 2000, height: 2000 } };

    expect(resolveCopilotPanelFrame({ layout: tiny, viewport: wide, sheetLift: 0, topLimit })).toMatchObject({
      width: 360,
      height: 360,
    });
    expect(resolveCopilotPanelFrame({ layout: huge, viewport: wide, sheetLift: 0, topLimit })).toMatchObject({
      width: 600,
      height: 720,
    });
  });

  it('expands to the largest size, whatever size was stored', () => {
    expect(
      resolveCopilotPanelFrame({
        layout: { ...defaultLayout, isExpanded: true },
        viewport: wide,
        sheetLift: 0,
        topLimit,
      })
    ).toEqual({ right: 16, bottom: 66, width: 600, height: 720 });
  });

  it('keeps a moved panel where it was put, ignoring the sheet lift', () => {
    const moved = { ...defaultLayout, offset: { right: 500, bottom: 100 } };

    expect(resolveCopilotPanelFrame({ layout: moved, viewport: wide, sheetLift: 57, topLimit })).toEqual({
      right: 500,
      bottom: 100,
      width: 400,
      height: 600,
    });
  });

  it('slides a moved panel back inside a smaller window before shrinking it', () => {
    const moved = { ...defaultLayout, offset: { right: 900, bottom: 200 } };

    // 1024 - 400 - 8 = 616 from the right; 700 - 560 - 56 = 84 from the bottom, at 80% of the height.
    expect(resolveCopilotPanelFrame({ layout: moved, viewport: short, sheetLift: 0, topLimit })).toEqual({
      right: 616,
      bottom: 84,
      width: 400,
      height: 560,
    });
  });
});

describe('resizeCopilotPanel', () => {
  const size = { width: 400, height: 600 };
  const max = getCopilotPanelMaxSize(wide, { right: 16, bottom: 66 }, topLimit);

  it('grows up and to the left from the top-left corner', () => {
    expect(resizeCopilotPanel({ size, edge: 'top-left', dx: -80, dy: -50, max })).toEqual({ width: 480, height: 650 });
  });

  it('changes only the height from the top edge and only the width from the left edge', () => {
    expect(resizeCopilotPanel({ size, edge: 'top', dx: -80, dy: 40, max })).toEqual({ width: 400, height: 560 });
    expect(resizeCopilotPanel({ size, edge: 'left', dx: 40, dy: -50, max })).toEqual({ width: 360, height: 600 });
  });

  it('stops at Linear’s limits and under the top bar', () => {
    expect(resizeCopilotPanel({ size, edge: 'top-left', dx: 500, dy: 500, max })).toEqual({ width: 360, height: 360 });
    expect(resizeCopilotPanel({ size, edge: 'top-left', dx: -900, dy: -900, max })).toEqual({
      width: 600,
      height: 720,
    });

    const lowMax = getCopilotPanelMaxSize(short, { right: 16, bottom: 200 }, topLimit);
    // 700 - 200 - 56 = 444 above a corner 200px from the bottom.
    expect(resizeCopilotPanel({ size, edge: 'top', dx: 0, dy: -300, max: lowMax }).height).toBe(444);
  });
});

describe('clampCopilotPanelPosition', () => {
  it('keeps a dragged panel inside the window and under the top bar', () => {
    const size = { width: 400, height: 600 };

    expect(clampCopilotPanelPosition({ left: -50, top: 0 }, { viewport: wide, size, topLimit })).toEqual({
      left: 8,
      top: 56,
    });
    expect(clampCopilotPanelPosition({ left: 5000, top: 5000 }, { viewport: wide, size, topLimit })).toEqual({
      left: 1032,
      top: 292,
    });
  });

  it('stops under a top bar that a banner pushed down', () => {
    const size = { width: 400, height: 600 };

    expect(clampCopilotPanelPosition({ left: 300, top: 60 }, { viewport: wide, size, topLimit: belowBanner })).toEqual({
      left: 300,
      top: 96,
    });
  });
});

describe('getCopilotDroppedOffset', () => {
  const size = { width: 400, height: 600 };

  // On the wide window the panel's left edge moves between 8 and 1440 - 400 - 8 = 1032, and its top edge between 56 and
  // 900 - 600 - 8 = 292. A panel that starts outside an edge's zone, 20% of that (204.8px and 47.2px), lands against the
  // edge anywhere in it; one that starts inside, within 24px.
  const middle = { left: 500, top: 150 };
  const home = { left: 1024, top: 234 };
  const drop = (left: number, top: number, { start = middle, sheetLift = 0, limit = topLimit, viewport = wide } = {}) =>
    getCopilotDroppedOffset({ left, top, start, size, viewport, sheetLift, topLimit: limit });

  it('measures where a panel dropped away from the edges is from the bottom-right corner', () => {
    expect(drop(500, 150)).toEqual({ right: 540, bottom: 150 });
  });

  it('pulls a panel let go most of the way to an edge against it', () => {
    expect(drop(150, 150)).toEqual({ right: 1032, bottom: 150 });
    expect(drop(500, 90)).toEqual({ right: 540, bottom: 244 });
    expect(drop(500, 270)).toEqual({ right: 540, bottom: 8 });
  });

  it('pulls a panel let go near a corner into it', () => {
    expect(drop(100, 80)).toEqual({ right: 1032, bottom: 244 });
    expect(drop(950, 80)).toEqual({ right: 8, bottom: 244 });
    expect(drop(100, 270)).toEqual({ right: 1032, bottom: 8 });
  });

  it('lets a panel be nudged off the edge it sits on', () => {
    // 132px off the right edge, inside the 204.8px a panel moving toward it would snap from.
    expect(drop(900, 234, { start: home })).toEqual({ right: 140, bottom: 66 });
    expect(drop(120, 150, { start: { left: 8, top: 150 } })).toEqual({ right: 920, bottom: 150 });
  });

  it('keeps a nudged panel where it is when a later drag drifts toward that edge', () => {
    // It starts 100px off the left edge, inside its zone, so 1px toward it does not pull it back.
    expect(drop(107, 200, { start: { left: 108, top: 150 } })).toEqual({ right: 933, bottom: 100 });
  });

  it('keeps a panel moved along an edge against it', () => {
    expect(drop(20, 200, { start: { left: 8, top: 150 } })).toEqual({ right: 1032, bottom: 100 });
  });

  it('pulls a panel with little room toward the nearer edge', () => {
    // 700px tall, the top edge moves between 56 and 92: let go 12px from the bottom, it lands there, not back on top.
    const shortWide = { width: 1440, height: 700 };
    expect(drop(500, 80, { start: { left: 500, top: 56 }, viewport: shortWide })).toEqual({ right: 540, bottom: 8 });
  });

  it('leaves a panel wider than the window where the drag put it', () => {
    // 380px wide, the drag holds the panel's left edge at 380 - 400 - 8 = -28; the window resize clamp takes it from there.
    expect(drop(-28, 150, { viewport: { width: 380, height: 900 } })).toEqual({ right: 8, bottom: 150 });
  });

  it('measures against a top bar that a banner pushed down', () => {
    // The top edge moves between 96 and 292, so 130 is within 39.2px of the top.
    expect(drop(500, 130, { limit: belowBanner })).toEqual({ right: 540, bottom: 204 });
  });

  it('keeps a panel pulled against the bottom over a sheet clear of its footer', () => {
    // The bottom edge rises 57px with the launcher: 900 - 600 - 8 - 57 = 235 is the lowest top edge.
    expect(drop(500, 270, { sheetLift: 57 })).toEqual({ right: 540, bottom: 65 });
  });

  it('puts a panel dropped into the bottom-right corner back above the launcher', () => {
    expect(drop(950, 270)).toBeUndefined();
    // Over a sheet too, where that spot is 57px higher.
    expect(drop(950, 270, { sheetLift: 57 })).toBeUndefined();
  });

  it('puts a panel dropped near its spot above the launcher back there', () => {
    // Pulled against the right edge, 8 from the right; 900 - 220 - 600 = 80 from the bottom: within 24px of 16 and 66.
    expect(drop(1010, 220)).toBeUndefined();
    // Over a sheet that spot is 57px higher, 123 from the bottom.
    expect(drop(1010, 180, { sheetLift: 57 })).toBeUndefined();
    expect(drop(1010, 180)).toEqual({ right: 8, bottom: 120 });
  });
});

describe('getCopilotDroppedLayout', () => {
  it('keeps a panel shrunk to fit above the launcher where it was dropped, at the size it showed', () => {
    // Over a sheet on a short window the panel above the launcher shrinks to 700 - 123 - 56 = 521px tall.
    const frame = resolveCopilotPanelFrame({ layout: defaultLayout, viewport: short, sheetLift: 57, topLimit });
    expect(frame).toEqual({ right: 16, bottom: 123, width: 400, height: 521 });

    const dropped = getCopilotDroppedLayout({
      layout: defaultLayout,
      frame,
      left: 200,
      top: 85,
      viewport: short,
      sheetLift: 57,
      topLimit,
    });

    expect(dropped).toEqual({ size: { width: 400, height: 521 }, offset: { right: 424, bottom: 94 } });
    // Its top edge stays at 700 - 94 - 521 = 85 instead of growing to 560px and jumping up under the top bar.
    expect(resolveCopilotPanelFrame({ layout: dropped, viewport: short, sheetLift: 57, topLimit })).toEqual({
      right: 424,
      bottom: 94,
      width: 400,
      height: 521,
    });
  });

  it('keeps an expanded panel expanded, with the size it collapses back to', () => {
    const layout = { size: COPILOT_PANEL_DEFAULT_SIZE, isExpanded: true };
    const frame = resolveCopilotPanelFrame({ layout, viewport: short, sheetLift: 57, topLimit });

    expect(
      getCopilotDroppedLayout({ layout, frame, left: 200, top: 85, viewport: short, sheetLift: 57, topLimit })
    ).toEqual({
      size: COPILOT_PANEL_DEFAULT_SIZE,
      isExpanded: true,
      offset: { right: 224, bottom: 94 },
    });
  });
});
