import { ASSIGNMENT_PATTERN, parseSender, unquote } from './parse-resend-credentials';
import type { SmtpEncryption } from './utils/smtp-encryption';

export type ParsedSmtpCredentials = {
  host?: string;
  port?: string;
  user?: string;
  password?: string;
  from?: string;
  senderName?: string;
  encryption?: SmtpEncryption;
};

/** `smtp://user:pass@host:587` or `smtps://…`, as Nodemailer, NextAuth and most frameworks take it. */
const URL_PATTERN = /\b(smtps?):\/\/([^\s"'`<>]+)/i;
/** `smtp.acme.com:587` or `203.0.113.10:587`, standing on its own. */
const HOST_AND_PORT_PATTERN =
  /^((?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,})|(?:\d{1,3}(?:\.\d{1,3}){3})):(\d{1,5})$/i;
/** Variables that are about mail; a pasted .env file also holds the database's host and password. */
const MAIL_VARIABLE_PATTERN = /SMTP|MAIL/;
const TRUE_PATTERN = /^(?:true|1|yes|on)$/i;
const FALSE_PATTERN = /^(?:false|0|no|off|null|none)$/i;

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // A password with a bare `%` isn't percent-encoded, so it is taken as written.
    return value;
  }
}

function parseUrl(scheme: string, rest: string): ParsedSmtpCredentials {
  const parsed: ParsedSmtpCredentials = {};
  // The last `@` ends the user and password: a password may hold one, a host can't.
  const atIndex = rest.lastIndexOf('@');
  const userInfo = atIndex === -1 ? '' : rest.slice(0, atIndex);
  const location = rest.slice(atIndex + 1);

  const [, host, port] = location.match(/^([^:/?#]+)(?::(\d{1,5}))?/) ?? [];
  if (!host) return parsed;

  parsed.host = host;
  if (port) parsed.port = port;

  if (userInfo) {
    const separatorIndex = userInfo.indexOf(':');
    const user = separatorIndex === -1 ? userInfo : userInfo.slice(0, separatorIndex);
    if (user) parsed.user = decode(user);
    if (separatorIndex !== -1) parsed.password = decode(userInfo.slice(separatorIndex + 1));
  }

  if (scheme.toLowerCase() === 'smtps' || /[?&]secure=true\b/i.test(location)) parsed.encryption = 'ssl';

  return parsed;
}

/**
 * `MAIL_ENCRYPTION=tls`, `EMAIL_USE_SSL=True`, `SMTP_SECURE=true` and the like. "off" for a mode that is turned
 * off (`EMAIL_USE_TLS=False`), which says something only once every such variable has been read.
 */
function parseEncryption(name: string, value: string): SmtpEncryption | 'off' | undefined {
  const isIgnore = /IGNORE/.test(name);
  // SMTP_IGNORE_TLS=false turns nothing on or off.
  if (FALSE_PATTERN.test(value)) return isIgnore ? undefined : 'off';

  if (!TRUE_PATTERN.test(value)) {
    // A named mode. Frameworks say "tls" for STARTTLS and "ssl" for TLS from the start.
    if (/^(?:ssl|smtps)$/i.test(value)) return 'ssl';
    if (/^(?:tls|starttls)$/i.test(value)) return 'starttls';

    return undefined;
  }

  if (isIgnore) return 'none';
  if (/STARTTLS/.test(name)) return 'starttls';
  if (/SSL|SECURE/.test(name)) return 'ssl';
  if (/TLS/.test(name)) return 'starttls';

  return undefined;
}

type VariableKind = 'sender' | 'password' | 'user' | 'port' | 'encryption' | 'host';

/** What a variable holds, by its name. The order matters: EMAIL_HOST_PASSWORD and EMAIL_HOST_USER name the host too. */
const VARIABLE_KINDS: [RegExp, VariableKind][] = [
  [/FROM|SENDER/, 'sender'],
  [/PASS|PWD|SECRET/, 'password'],
  [/USER|LOGIN/, 'user'],
  [/PORT/, 'port'],
  [/ENCRYPTION|SECURE|SSL|TLS/, 'encryption'],
  [/HOST|SERVER/, 'host'],
];

function readSender(parsed: ParsedSmtpCredentials, name: string, value: string) {
  const sender = parseSender(value);

  if (sender.from) {
    parsed.from ??= sender.from;
    if (sender.senderName) parsed.senderName ??= sender.senderName;
  } else if (/NAME/.test(name)) {
    // e.g. MAIL_FROM_NAME=Acme, which wins over a name found inside the address variable.
    parsed.senderName = value;
  }
}

function readVariable(
  parsed: ParsedSmtpCredentials,
  kind: Exclude<VariableKind, 'encryption'>,
  name: string,
  value: string
) {
  switch (kind) {
    case 'sender':
      readSender(parsed, name, value);
      break;
    case 'port':
      if (/^\d{1,5}$/.test(value)) parsed.port ??= value;
      break;
    default:
      parsed[kind] ??= value;
  }
}

function parseAssignments(lines: string[]): ParsedSmtpCredentials {
  const parsed: ParsedSmtpCredentials = {};
  let isEncryptionOff = false;

  for (const line of lines) {
    const assignment = line.match(ASSIGNMENT_PATTERN);
    if (!assignment) continue;

    const name = assignment[1].toUpperCase();
    const kind = MAIL_VARIABLE_PATTERN.test(name)
      ? VARIABLE_KINDS.find(([pattern]) => pattern.test(name))?.[1]
      : undefined;
    // A quoted password is taken as written: its spaces can be part of it.
    const value = unquote(assignment[2], kind === 'password');
    if (!value || !kind) continue;

    if (kind !== 'encryption') {
      readVariable(parsed, kind, name, value);
      continue;
    }

    const mode = parseEncryption(name, value);
    if (mode === 'off') isEncryptionOff = true;
    else parsed.encryption ??= mode;
  }

  // Every mode named is turned off (SMTP_SECURE=false, EMAIL_USE_TLS=False): TLS only if the server offers it,
  // which also connects to a server without it. The port isn't asked.
  if (!parsed.encryption && isEncryptionOff) parsed.encryption = 'auto';

  return parsed;
}

function countFields(parsed: ParsedSmtpCredentials): number {
  return Object.values(parsed).filter((value) => value !== undefined).length;
}

/**
 * Best-effort read of pasted SMTP settings: a connection URL, `host:port`, or a block of environment variables
 * (`SMTP_HOST`, `MAIL_USERNAME`, `EMAIL_HOST_PASSWORD`, ...). Undefined for anything else, such as a bare host
 * or password, which is left for the field it was pasted into.
 */
export function parseSmtpCredentials(text: string): ParsedSmtpCredentials | undefined {
  const trimmed = text.trim();
  // Commented-out lines often hold an old server or password, so they are not read.
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('#'));

  const hostAndPort = trimmed.match(HOST_AND_PORT_PATTERN);
  const url = lines.join('\n').match(URL_PATTERN);

  let parsed: ParsedSmtpCredentials;
  if (hostAndPort) {
    parsed = { host: hostAndPort[1], port: hostAndPort[2] };
  } else {
    const fromAssignments = parseAssignments(lines);
    const fromUrl = url ? parseUrl(url[1], url[2]) : {};
    // One variable on its own is a value for its field, not a block; a URL is always worth reading.
    if (!fromUrl.host && countFields(fromAssignments) < 2) return undefined;

    // The URL is the most specific thing in the block, so it wins over variables that repeat it.
    parsed = { ...fromAssignments, ...fromUrl };
    // The variable that holds the URL (EMAIL_SERVER=smtp://…) names a host, but isn't one.
    if (parsed.host && URL_PATTERN.test(parsed.host)) delete parsed.host;
  }

  // Without a stated mode, the port says it: 465 is TLS from the start, 587 is STARTTLS.
  if (!parsed.encryption && parsed.port === '465') parsed.encryption = 'ssl';
  if (!parsed.encryption && parsed.port === '587') parsed.encryption = 'starttls';

  return countFields(parsed) > 0 ? parsed : undefined;
}
