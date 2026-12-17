/**
 * Copies each item into the target environment at once, and reports each one as soon as it is saved there, even when a
 * later step of its copy fails: a saved item changed the target either way. Every copy finishes before a failure moves
 * on, so a failure never hides a copy that was still running; then the failure that happened first is thrown, the same
 * one `Promise.all` would throw.
 *
 * `copy` calls `saved` once its item is in the target.
 */
export async function copyEach(
  ids: string[],
  copy: (id: string, saved: () => void) => Promise<unknown>,
  onSaved: (id: string) => void
): Promise<void> {
  const reported = new Set<string>();
  const failures: unknown[] = [];

  await Promise.all(
    ids.map(async (id) => {
      try {
        await copy(id, () => {
          if (reported.has(id)) {
            return;
          }

          reported.add(id);
          onSaved(id);
        });
      } catch (error) {
        failures.push(error);
      }
    })
  );

  if (failures.length > 0) {
    throw failures[0];
  }
}
