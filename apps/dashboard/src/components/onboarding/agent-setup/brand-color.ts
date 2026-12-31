import type { BrandEnrichmentStatus, IBrandColor } from '@novu/shared';

const HEX_COLOR = /^#?([0-9a-f]{6})$/i;
// White text on the button has to stay readable. The label is 14px medium, which is normal text for WCAG AA: 4.5:1.
const MIN_CONTRAST_WITH_WHITE = 4.5;

function contrastWithWhite(hex: string): number {
  const [red, green, blue] = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;

    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;

  return 1.05 / (luminance + 0.05);
}

/**
 * The first of the organization's brand colors that white text reads on, as `#rrggbb`. Absent when there is none, so
 * the caller keeps its own color.
 */
export function pickBrandButtonColor(colors: IBrandColor[] | undefined): string | undefined {
  for (const color of colors ?? []) {
    const hex = HEX_COLOR.exec(color.hex.trim())?.[1];

    if (hex && contrastWithWhite(hex) >= MIN_CONTRAST_WITH_WHITE) {
      return `#${hex.toLowerCase()}`;
    }
  }

  return undefined;
}

const REFETCH_EVERY_MS = 3000;
// The lookup starts after the organization is created, and again after its domain is saved, without the page being
// told. So the page keeps asking for a while even when the first answer has no lookup or a finished one.
const WAIT_FOR_LOOKUP_TO_START_MS = 30_000;
// A lookup that never leaves `pending` must not keep the page asking for as long as it is open.
const WAIT_FOR_LOOKUP_TO_END_MS = 120_000;

/** How soon to ask for the brand again, or `false` to stop. `elapsedMs` counts from when the page first asked. */
export function getBrandRefetchInterval(status: BrandEnrichmentStatus | undefined, elapsedMs: number): number | false {
  if (elapsedMs < WAIT_FOR_LOOKUP_TO_START_MS) return REFETCH_EVERY_MS;
  if (status === 'pending' && elapsedMs < WAIT_FOR_LOOKUP_TO_END_MS) return REFETCH_EVERY_MS;

  return false;
}
