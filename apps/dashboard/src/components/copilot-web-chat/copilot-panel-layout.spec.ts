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

  it('measures where a dropped panel is from the bottom-right corner', () => {
    expect(getCopilotDroppedOffset({ left: 200, top: 100, size, viewport: wide, sheetLift: 0 })).toEqual({
      right: 840,
      bottom: 200,
    });
  });

  it('puts a panel dropped near its spot above the launcher back there', () => {
    // 1440 - 1010 - 400 = 30 from the right, 900 - 220 - 600 = 80 from the bottom: within 24px of 16 and 66.
    expect(getCopilotDroppedOffset({ left: 1010, top: 220, size, viewport: wide, sheetLift: 0 })).toBeUndefined();
    // Over a sheet that spot is 57px higher.
    expect(getCopilotDroppedOffset({ left: 1010, top: 220, size, viewport: wide, sheetLift: 57 })).toEqual({
      right: 30,
      bottom: 80,
    });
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
      top: 80,
      viewport: short,
      sheetLift: 57,
    });

    expect(dropped).toEqual({ size: { width: 400, height: 521 }, offset: { right: 424, bottom: 99 } });
    // Its top edge stays at 700 - 99 - 521 = 80 instead of growing to 560px and jumping up under the top bar.
    expect(resolveCopilotPanelFrame({ layout: dropped, viewport: short, sheetLift: 57, topLimit })).toEqual({
      right: 424,
      bottom: 99,
      width: 400,
      height: 521,
    });
  });

  it('keeps an expanded panel expanded, with the size it collapses back to', () => {
    const layout = { size: COPILOT_PANEL_DEFAULT_SIZE, isExpanded: true };
    const frame = resolveCopilotPanelFrame({ layout, viewport: short, sheetLift: 57, topLimit });

    expect(getCopilotDroppedLayout({ layout, frame, left: 200, top: 80, viewport: short, sheetLift: 57 })).toEqual({
      size: COPILOT_PANEL_DEFAULT_SIZE,
      isExpanded: true,
      offset: { right: 224, bottom: 99 },
    });
  });
});
