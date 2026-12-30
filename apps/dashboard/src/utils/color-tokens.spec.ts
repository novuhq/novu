import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

const UTILITIES =
  'text|bg|border(?:-[trblxyse])?|fill|stroke|ring(?:-offset)?|divide|from|to|via|outline|decoration|placeholder|caret';

/** Names replaced by the Novu 1000 ones. Tailwind ignores them silently, so a stray use renders without a colour. */
const REMOVED = [
  'text-(?:strong|sub|soft|disabled|white)',
  'icon-(?:strong|sub|soft|disabled|white)',
  'bg-(?:strong|surface|sub|soft|weak|white|muted)',
  'stroke-(?:strong|sub|soft|weak|white)',
  'static-(?:black|white)',
  'faded-(?:dark|base|light|lighter)',
  '(?:foreground|gray)-\\d+',
  'background',
  'accent',
  'input',
  'destructive',
].join('|');

/** The utility already says it: `bg-base`, not `bg-bg-base`. */
const DOUBLED =
  'bg-bg-(?:base|subtle|disabled|highlight)|(?:border(?:-[trblxyse])?|divide)-border-(?:base|strong|interactive|error)';

/** Short names only exist for `bg`, `border` and `divide`. Elsewhere the full role is needed, like `ring-border-base`. */
const NO_CSS = '(?:ring|fill|stroke|outline)-(?:base|subtle|strong)|text-(?:subtle|muted|strong)|border-subtle';

const OLD_CLASS = new RegExp(
  `(?<![\\w-])(?:(?:${UTILITIES})-(?:${REMOVED})|${DOUBLED}|${NO_CSS})(?![\\w-])|var\\(--(?:${REMOVED})\\)`,
  'g'
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) return sourceFiles(path);

    return /\.(ts|tsx|css)$/.test(entry.name) && !entry.name.includes('.spec.') ? [path] : [];
  });
}

describe('colour tokens', () => {
  it.each([
    'text-text-soft',
    'hover:bg-bg-weak/50',
    'bg-bg-base',
    'ring-base',
    'text-subtle',
    'hsl(var(--stroke-soft))',
  ])('rejects %s', (value) => {
    expect(value.match(OLD_CLASS)).not.toBeNull();
  });

  it.each(['text-fg-muted', 'bg-base', 'border-b-base', 'ring-border-base', 'text-base', 'hsl(var(--bg-base))'])(
    'accepts %s',
    (value) => {
      expect(value.match(OLD_CLASS)).toBeNull();
    }
  );

  it('uses the Novu 1000 names, see .cursor/rules/dashboard.mdc', () => {
    const found = sourceFiles(SRC).flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(OLD_CLASS)].map((match) => `${relative(SRC, path)}: ${match[0]}`)
    );

    expect(found).toEqual([]);
  });
});
