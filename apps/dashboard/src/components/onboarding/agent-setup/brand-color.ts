import type { IBrandColor } from '@novu/shared';

const HEX_COLOR = /^#?([0-9a-f]{6})$/i;
// White text on the button has to stay readable. 3:1 is the WCAG minimum for a control's text at this weight.
const MIN_CONTRAST_WITH_WHITE = 3;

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
