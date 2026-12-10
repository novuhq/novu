/** The HTTP status an API error answered with; a network failure has none. */
export function responseStatusOf(error: Error | null | undefined): number | undefined {
  if (!error || !('status' in error)) {
    return undefined;
  }

  return typeof error.status === 'number' ? error.status : undefined;
}
