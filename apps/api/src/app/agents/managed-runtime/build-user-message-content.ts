import type { PinoLogger } from '@novu/application-generic';
import { type ContentPart, type Message, MessageRole } from '@novu/thalamus';
import type { StoredAttachment } from '../conversation-runtime/conversation/agent-attachment-storage.service';

/**
 * Media types Claude can consume natively as vision / document content.
 * Text files are inlined as a text part (Thalamus maps `file` parts to a
 * base64 document source, which Anthropic only accepts for PDFs). Anything
 * else is left out of the model turn (the file is still stored) and replaced by
 * a short note, so the model can tell the user and a file-only message never
 * becomes an empty text block, which Anthropic rejects with a 400.
 */
const IMAGE_MEDIA_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const PDF_MEDIA_TYPE = 'application/pdf';
const TEXT_MEDIA_TYPES = new Set(['text/plain', 'text/csv', 'text/markdown', 'application/json']);

/**
 * Anthropic-safe budgets applied before base64-encoding. Base64 inflates raw
 * bytes by ~33%, and the whole request must stay under the API's ~32 MB limit,
 * so the aggregate budget is deliberately conservative. Over-budget files are
 * skipped (warned and noted to the model), never fatal. Text is not
 * base64-encoded, so it uses a tighter per-file cap and does not count against
 * the media budget.
 */
const MAX_MEDIA_FILES = 15;
const MAX_MEDIA_BYTES_PER_FILE = 10 * 1024 * 1024;
const MAX_AGGREGATE_MEDIA_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_BYTES = 256 * 1024;

export interface BuildUserMessageContentParams {
  userMessageText: string;
  attachments?: StoredAttachment[];
  /** Attachments on the inbound message, including any that could not be stored. */
  receivedAttachmentCount?: number;
  /** Reads raw object bytes for a storageKey; returns null when missing. */
  getBytes: (storageKey: string) => Promise<Buffer | null>;
  logger?: Pick<PinoLogger, 'warn'>;
}

/** Lowercase the media type and strip any `; charset=…` parameters. */
function normalizeMediaType(mimeType?: string): string | undefined {
  if (!mimeType) {
    return undefined;
  }

  const normalized = mimeType.split(';')[0]?.trim().toLowerCase();

  return normalized || undefined;
}

/**
 * Build the content for the current user turn. Inbound image/PDF attachments
 * are inlined as base64 Thalamus content parts (files first, then the text —
 * Anthropic recommends image-then-text). Text attachments are decoded and
 * prepended to the user text, as are notes about files that were left out.
 * Returns a plain string when there are no image/PDF parts.
 */
export async function buildUserMessageContent(params: BuildUserMessageContentParams): Promise<string | ContentPart[]> {
  const { userMessageText, attachments = [], receivedAttachmentCount = 0, getBytes, logger } = params;
  const unstoredCount = Math.max(0, receivedAttachmentCount - attachments.length);

  if (!attachments.length && !unstoredCount) {
    return userMessageText;
  }

  const mediaParts: ContentPart[] = [];
  const textSnippets: string[] = [];
  let aggregateBytes = 0;

  for (const attachment of attachments) {
    const resolved = await resolveAttachment(attachment, {
      mediaCount: mediaParts.length,
      aggregateBytes,
      getBytes,
      logger,
    });

    if (typeof resolved === 'string') {
      textSnippets.push(resolved);
      continue;
    }

    mediaParts.push(resolved.part);
    aggregateBytes += resolved.byteLength;
  }

  if (unstoredCount) {
    textSnippets.push(`[${unstoredCount} attached file(s) could not be read: file could not be loaded]`);
  }

  const turnText = joinUserTurnText(textSnippets, userMessageText);

  if (!mediaParts.length) {
    return turnText;
  }

  const parts: ContentPart[] = [...mediaParts];

  if (turnText.trim()) {
    parts.push({ type: 'text', text: turnText });
  }

  return parts;
}

interface ResolveAttachmentContext extends Pick<BuildUserMessageContentParams, 'getBytes' | 'logger'> {
  /** Image/PDF parts already in the turn. */
  mediaCount: number;
  /** Raw bytes of the image/PDF parts already in the turn. */
  aggregateBytes: number;
}

/** Resolve one attachment to a media part, or to text: its contents, or a note saying why it was left out. */
async function resolveAttachment(
  attachment: StoredAttachment,
  { mediaCount, aggregateBytes, getBytes, logger }: ResolveAttachmentContext
): Promise<string | { part: ContentPart; byteLength: number }> {
  const mediaType = normalizeMediaType(attachment.mimeType);
  const isText = mediaType !== undefined && TEXT_MEDIA_TYPES.has(mediaType);

  if (!mediaType || (!isText && mediaType !== PDF_MEDIA_TYPE && !IMAGE_MEDIA_TYPES.has(mediaType))) {
    logger?.warn(
      { mimeType: attachment.mimeType, name: attachment.name },
      'Skipping inbound attachment with unsupported media type for model turn'
    );

    return toSkippedNote(attachment, 'unsupported file type');
  }

  if (!isText && mediaCount >= MAX_MEDIA_FILES) {
    logger?.warn(
      { cap: MAX_MEDIA_FILES, name: attachment.name },
      'Skipping inbound attachment over media count cap for model turn'
    );

    return toSkippedNote(attachment, 'too many files in one message');
  }

  const perFileCap = isText ? MAX_TEXT_BYTES : MAX_MEDIA_BYTES_PER_FILE;
  if (attachment.size != null && attachment.size > perFileCap) {
    logger?.warn(
      { size: attachment.size, cap: perFileCap, name: attachment.name },
      'Skipping inbound attachment over per-file size cap for model turn'
    );

    return toSkippedNote(attachment, 'file is too large');
  }

  const bytes = await readAttachmentBytes(attachment, { getBytes, logger });
  if (!bytes) {
    return toSkippedNote(attachment, 'file could not be loaded');
  }

  if (bytes.length > perFileCap) {
    logger?.warn(
      { byteLength: bytes.length, cap: perFileCap, name: attachment.name },
      'Skipping inbound attachment over per-file size cap after read for model turn'
    );

    return toSkippedNote(attachment, 'file is too large');
  }

  if (isText) {
    return resolveTextAttachment(attachment, bytes, logger);
  }

  if (aggregateBytes + bytes.length > MAX_AGGREGATE_MEDIA_BYTES) {
    logger?.warn(
      { byteLength: bytes.length, aggregateBytes, cap: MAX_AGGREGATE_MEDIA_BYTES, name: attachment.name },
      'Skipping inbound attachment over aggregate media budget for model turn'
    );

    return toSkippedNote(attachment, 'files in the message are too large in total');
  }

  return { part: toMediaPart(bytes, mediaType, attachment.name), byteLength: bytes.length };
}

async function readAttachmentBytes(
  attachment: StoredAttachment,
  { getBytes, logger }: Pick<BuildUserMessageContentParams, 'getBytes' | 'logger'>
): Promise<Buffer | null> {
  try {
    const bytes = await getBytes(attachment.storageKey);
    if (!bytes) {
      logger?.warn({ name: attachment.name }, 'Inbound attachment missing from storage; omitting from model turn');
    }

    return bytes;
  } catch (err) {
    logger?.warn(err, 'Failed to read inbound attachment bytes; omitting from model turn');

    return null;
  }
}

function resolveTextAttachment(
  attachment: StoredAttachment,
  bytes: Buffer,
  logger: BuildUserMessageContentParams['logger']
): string {
  const snippet = toTextSnippet(bytes, attachment.name);
  if (snippet) {
    return snippet;
  }

  logger?.warn({ name: attachment.name }, 'Skipping inbound text attachment that is empty or not valid UTF-8 text');

  return toSkippedNote(attachment, 'file is empty or not readable as text');
}

function toMediaPart(bytes: Buffer, mediaType: string, name?: string): ContentPart {
  const data = bytes.toString('base64');

  if (mediaType === PDF_MEDIA_TYPE) {
    return { type: 'file', data, mediaType, ...(name ? { name } : {}) };
  }

  return { type: 'image', data, mediaType };
}

function toSkippedNote(attachment: StoredAttachment, reason: string): string {
  const name = attachment.name?.trim();
  const mediaType = normalizeMediaType(attachment.mimeType);
  const label = [name ? `"${name}"` : undefined, mediaType ? `(${mediaType})` : undefined].filter(Boolean).join(' ');

  return `[Attached file${label ? ` ${label}` : ''} could not be read: ${reason}]`;
}

function toTextSnippet(bytes: Buffer, name?: string): string | null {
  if (bytes.includes(0)) {
    return null;
  }

  const body = bytes.toString('utf8').replace(/^\uFEFF/, '');
  if (!body.trim()) {
    return null;
  }

  if (name?.trim()) {
    return `Attached file "${name.trim()}":\n${body}`;
  }

  return `Attached file:\n${body}`;
}

function joinUserTurnText(textSnippets: string[], userMessageText: string): string {
  if (textSnippets.length === 0) {
    return userMessageText;
  }

  const parts = [...textSnippets];
  if (userMessageText.trim()) {
    parts.push(userMessageText);
  }

  return parts.join('\n\n');
}

/**
 * Replace the content of the most recent USER row with the resolved turn body.
 * Used for the new-session path, where history is collapsed to text first and
 * only the current turn's files are attached. A string body still applies so
 * inlined text file contents reach the model.
 */
export function applyUserContentToLatestUserTurn(messages: Message[], userContent: string | ContentPart[]): Message[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === MessageRole.USER) {
      messages[i] = { ...messages[i], content: userContent };
      break;
    }
  }

  return messages;
}

function contentText(content: Message['content']): string {
  if (typeof content === 'string') {
    return content;
  }

  return content
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

/** True when a send would carry nothing but an empty user text block, which Anthropic rejects. */
export function isBlankTurn(messages: Message[]): boolean {
  return messages.every((message) => !hasNonTextParts(message.content) && !contentText(message.content).trim());
}

function hasNonTextParts(content: Message['content']): boolean {
  return Array.isArray(content) && content.some((part) => part.type !== 'text');
}

/**
 * Thalamus `packUserMessage` keeps image/file parts only when the USER row has
 * no preceding ASSISTANT/SYSTEM context in the same send. Otherwise it
 * `toText()`s the user content and Claude never sees the file.
 *
 * When the current USER turn carries media, fold any preceding rows into a
 * trailing text part so the send is a single USER message.
 */
export function preserveMediaThroughThalamusPacking(messages: Message[]): Message[] {
  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === MessageRole.USER) {
      lastUserIndex = i;
      break;
    }
  }

  if (lastUserIndex <= 0) {
    return messages;
  }

  const userMessage = messages[lastUserIndex];
  if (!hasNonTextParts(userMessage.content)) {
    return messages;
  }

  const contextText = messages
    .slice(0, lastUserIndex)
    .map((message) => contentText(message.content).trim())
    .filter((text) => text.length > 0)
    .join('\n\n');
  const userParts = userMessage.content as ContentPart[];
  const mediaParts = userParts.filter((part) => part.type !== 'text');
  const userText = userParts
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
  const combinedText = [contextText, userText].filter((text) => text.trim().length > 0).join('\n\n');
  const content: ContentPart[] = [...mediaParts];

  if (combinedText) {
    content.push({ type: 'text', text: combinedText });
  }

  return [{ role: MessageRole.USER, content }, ...messages.slice(lastUserIndex + 1)];
}
