import { useReducedMotion } from 'motion/react';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/** Every page renders its own layout, so a page change mounts a new sidebar: it starts where the last one was. */
let lastScrollTop = 0;

function scrollToActiveLink(nav: HTMLElement, behavior: ScrollBehavior) {
  const navRect = nav.getBoundingClientRect();
  const linkRects = Array.from(nav.querySelectorAll('[aria-current="page"]'), (link) => link.getBoundingClientRect());
  const isInView = linkRects.some((rect) => rect.top >= navRect.top && rect.bottom <= navRect.bottom);

  // The desktop sidebar has no height on small screens, where it's hidden.
  if (!linkRects.length || isInView || !navRect.height) {
    return;
  }

  const [linkRect] = linkRects;
  const centerOffset = (navRect.height - linkRect.height) / 2;

  nav.scrollTo({ top: nav.scrollTop + linkRect.top - navRect.top - centerOffset, behavior });
}

/**
 * Scrolls the sidebar to the current page's link when it's out of view. Permissions, flags and the plan card load after
 * the page and move the links, so it follows each size change until the user scrolls or clicks in the sidebar.
 */
export function useScrollToActiveLink(navRef: RefObject<HTMLElement | null>, environmentSlug: string | undefined) {
  const { pathname } = useLocation();
  // `/env/default/…` turns into the environment's own slug once it loads, which is still the same page.
  const page = pathname.replace(/^\/env\/[^/]+/, '');
  const shouldReduceMotion = useReducedMotion();
  const isUserInControlRef = useRef(false);

  useLayoutEffect(() => {
    const nav = navRef.current;

    if (!nav) {
      return;
    }

    const saveScrollTop = () => {
      lastScrollTop = nav.scrollTop;
    };

    nav.scrollTop = lastScrollTop;
    nav.addEventListener('scroll', saveScrollTop, { passive: true });

    return () => nav.removeEventListener('scroll', saveScrollTop);
  }, [navRef]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each page starts with the sidebar following its link.
  useEffect(() => {
    isUserInControlRef.current = false;
  }, [page]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a page change in the same layout moves the active link, and no link is active until the environment loads; neither changes a size.
  useEffect(() => {
    const nav = navRef.current;

    if (!nav || isUserInControlRef.current) {
      return;
    }

    // An observer reports once as it starts, which is the scroll on open.
    const observer = new ResizeObserver(() => scrollToActiveLink(nav, shouldReduceMotion ? 'instant' : 'smooth'));
    const stopFollowing = () => {
      isUserInControlRef.current = true;
      observer.disconnect();
    };

    for (const element of [nav, ...nav.children]) {
      observer.observe(element);
    }

    for (const event of USER_SCROLL_EVENTS) {
      nav.addEventListener(event, stopFollowing, { passive: true });
    }

    return () => {
      observer.disconnect();

      for (const event of USER_SCROLL_EVENTS) {
        nav.removeEventListener(event, stopFollowing);
      }
    };
  }, [navRef, pathname, environmentSlug, shouldReduceMotion]);
}
