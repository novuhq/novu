const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;

/**
 * The creation time encoded in a MongoDB ObjectId: its first 4 bytes are the seconds since the epoch.
 * Lets hot-path code know when a document was created without reading it. Returns undefined for
 * anything that is not a 24-character hex ObjectId.
 */
export function getObjectIdCreatedAt(id: string | undefined): string | undefined {
  if (!id || !OBJECT_ID_PATTERN.test(id)) return undefined;

  const seconds = parseInt(id.substring(0, 8), 16);

  return new Date(seconds * 1000).toISOString();
}
