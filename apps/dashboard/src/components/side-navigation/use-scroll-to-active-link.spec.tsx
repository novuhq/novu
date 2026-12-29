/**
 * @vitest-environment jsdom
 */
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, type NavigateFunction, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavigationLink } from './navigation-link';
import { useScrollToActiveLink } from './use-scroll-to-active-link';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAV_HEIGHT = 200;
const LINK_HEIGHT = 20;
const PAGES = Array.from({ length: 20 }, (_, index) => `/env/dev/page-${String(index).padStart(2, '0')}`);

const scrollTo = vi.fn();
const observers = new Set<() => void>();
let root: Root | undefined;
let navigate: NavigateFunction;

/** jsdom has no layout: this one reports once as it starts, as a browser does, and then on `resize()`. */
class FakeResizeObserver {
  constructor(private readonly callback: () => void) {}

  observe() {
    if (!observers.has(this.callback)) {
      observers.add(this.callback);
      this.callback();
    }
  }

  disconnect() {
    observers.delete(this.callback);
  }
}

function resize() {
  for (const callback of [...observers]) {
    callback();
  }
}

/** Links are stacked from the top of a nav that shows ten of them. */
function getRect(this: Element): DOMRect {
  if (this.tagName === 'NAV') {
    return { top: 0, bottom: NAV_HEIGHT, height: NAV_HEIGHT } as DOMRect;
  }

  const nav = this.closest('nav') as HTMLElement;
  const index = [...nav.querySelectorAll('a, span')].indexOf(this);

  const top = index * LINK_HEIGHT - nav.scrollTop;

  return { top, bottom: top + LINK_HEIGHT, height: LINK_HEIGHT } as DOMRect;
}

function Sidebar({ environmentSlug }: { environmentSlug: string }) {
  const navRef = useRef<HTMLElement>(null);

  navigate = useNavigate();
  useScrollToActiveLink(navRef, environmentSlug);

  return (
    <nav ref={navRef}>
      <div>
        {PAGES.map((page) => (
          <NavigationLink key={page} to={environmentSlug ? page : undefined}>
            {page}
          </NavigationLink>
        ))}
      </div>
    </nav>
  );
}

function open(page: string, environmentSlug = 'dev'): HTMLElement {
  act(() => root?.unmount());
  document.body.innerHTML = '<main></main>';
  root = createRoot(document.querySelector('main') as HTMLElement);
  render(page, environmentSlug);

  return document.querySelector('nav') as HTMLElement;
}

function render(page: string, environmentSlug: string) {
  act(() =>
    root?.render(
      <MemoryRouter initialEntries={[page]}>
        <Sidebar environmentSlug={environmentSlug} />
      </MemoryRouter>
    )
  );
}

function scrollByHand(nav: HTMLElement, top: number) {
  nav.scrollTop = top;
  nav.dispatchEvent(new Event('scroll'));
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(getRect);
  Element.prototype.scrollTo = scrollTo;
  scrollByHand(open(PAGES[0]), 0);
  scrollTo.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  observers.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sidebar scroll to the active link', () => {
  it('scrolls smoothly to center a link that is out of view', () => {
    open(PAGES[15]);

    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 210, behavior: 'smooth' });
  });

  it('does not move when the link is in view', () => {
    open(PAGES[5]);

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('starts where the last page left the sidebar', () => {
    scrollByHand(open(PAGES[0]), 150);

    const nav = open(PAGES[15]);

    expect(nav.scrollTop).toBe(150);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls once the environment loads, which makes the link active', () => {
    open(PAGES[15], '');
    expect(scrollTo).not.toHaveBeenCalled();

    render(PAGES[15], 'dev');

    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('follows the link as content loads, until the user takes over', () => {
    const nav = open(PAGES[15]);
    resize();
    expect(scrollTo).toHaveBeenCalledTimes(2);

    nav.dispatchEvent(new Event('wheel'));
    resize();

    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('stays with the user when the environment loads after they scroll', () => {
    const nav = open(PAGES[15], '');

    nav.dispatchEvent(new Event('wheel'));
    render(PAGES[15], 'dev');

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('stays with the user when only the environment in the URL changes', () => {
    const nav = open(PAGES[15].replace('dev', 'default'));

    nav.dispatchEvent(new Event('wheel'));
    act(() => navigate(PAGES[15]));

    expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe(PAGES[15]);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('follows again when the next page opens in the same layout', () => {
    const nav = open(PAGES[5]);

    nav.dispatchEvent(new Event('wheel'));
    act(() => navigate(PAGES[15]));

    expect(scrollTo).toHaveBeenCalledTimes(1);
  });
});
