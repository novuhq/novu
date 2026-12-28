import sinon from 'sinon';

/**
 * Runs `action` with the clock `ms` in the past. The API runs in the tests' own process, so a short-lived token it signs
 * in `action` has already expired afterwards, with no need to wait.
 */
export async function withPastClock<T>(ms: number, action: () => Promise<T>): Promise<T> {
  const clock = sinon.useFakeTimers({ now: Date.now() - ms, toFake: ['Date'] });

  try {
    return await action();
  } finally {
    clock.restore();
  }
}
