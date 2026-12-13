export type PayloadTokenKind = 'key' | 'string' | 'number' | 'literal' | 'punctuation' | 'space';

export type PayloadToken = { start: number; text: string; kind: PayloadTokenKind };

export type PayloadLine = { number: number; tokens: PayloadToken[]; isChange: boolean };

// Matches the pieces `JSON.stringify(value, null, 2)` writes: a key, a string, a number, a literal, punctuation, spaces.
const TOKEN_PATTERN =
  /("(?:[^"\\]|\\.)*")(?=\s*:)|("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],:])|(\s+)/g;

function kindOf(match: RegExpMatchArray): PayloadTokenKind {
  if (match[1]) {
    return 'key';
  }

  if (match[2]) {
    return 'string';
  }

  if (match[3]) {
    return 'number';
  }

  if (match[4]) {
    return 'literal';
  }

  return match[5] ? 'punctuation' : 'space';
}

function tokenize(line: string): PayloadToken[] {
  return [...line.matchAll(TOKEN_PATTERN)].map((match) => ({
    start: match.index ?? 0,
    text: match[0],
    kind: kindOf(match),
  }));
}

/** The lines of the event's `changes` list, from `"changes": [` to its closing `]`; none when nothing changed. */
function changeLines(lines: string[]): { first: number; last: number } | null {
  const first = lines.indexOf('  "changes": [');
  const last = lines.findIndex((line, index) => index > first && line.startsWith('  ]'));

  return first >= 0 && last > first ? { first, last } : null;
}

/** An event's JSON (`JSON.stringify(event, null, 2)`) split into numbered, colored lines, its changes marked. */
export function payloadLines(payload: string): PayloadLine[] {
  const lines = payload.split('\n');
  const changes = changeLines(lines);

  return lines.map((line, index) => ({
    number: index + 1,
    tokens: tokenize(line),
    isChange: changes !== null && index >= changes.first && index <= changes.last,
  }));
}
