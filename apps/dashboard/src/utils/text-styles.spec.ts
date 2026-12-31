import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

/** Names replaced by the Novu 1000 ones. Tailwind ignores them silently, so a stray use renders at the parent's size. */
const OLD_STYLE =
  /(?<![\w-])text-(?:(?:label|paragraph|subheading|code)-(?:2xs|xs|sm|md|lg|xl)|title-h[1-6])(?![\w-])/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) return sourceFiles(path);

    return /\.(ts|tsx|css)$/.test(entry.name) && !entry.name.includes('.spec.') ? [path] : [];
  });
}

describe('text styles', () => {
  it.each(['text-label-xs', 'md:text-paragraph-sm', 'text-title-h5', 'text-code-2xs'])('rejects %s', (value) => {
    expect(value.match(OLD_STYLE)).not.toBeNull();
  });

  it.each(['text-label-xsmall-plus', 'text-paragraph-medium', 'text-display-h4', 'text-code-label-xsmall'])(
    'accepts %s',
    (value) => {
      expect(value.match(OLD_STYLE)).toBeNull();
    }
  );

  it('uses the Novu 1000 names, see .cursor/rules/dashboard.mdc', () => {
    const found = sourceFiles(SRC).flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(OLD_STYLE)].map((match) => `${relative(SRC, path)}: ${match[0]}`)
    );

    expect(found).toEqual([]);
  });
});
