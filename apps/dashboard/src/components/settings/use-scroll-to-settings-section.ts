import { type RefObject, useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Scrolls a settings section into view when the URL names its anchor, once it shows: on a fresh visit the flags and
 * reads that show it may load after the page.
 */
export function useScrollToSettingsSection(
  anchor: string,
  sectionRef: RefObject<HTMLElement | null>,
  isShown: boolean
) {
  const { hash, key } = useLocation();
  const isNamed = hash === `#${anchor}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` scrolls again when the same link is opened again.
  useEffect(() => {
    if (!isNamed || !isShown) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    return () => cancelAnimationFrame(frame);
  }, [isNamed, isShown, key, sectionRef]);
}
