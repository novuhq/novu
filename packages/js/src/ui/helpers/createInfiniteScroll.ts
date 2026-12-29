import { Accessor, batch, createEffect, createResource, createSignal, on, onCleanup, onMount, Setter } from 'solid-js';

type Page<T> = { data: T[]; hasMore: boolean };

export function createInfiniteScroll<T>(
  /** Resolves to `undefined` when the page could not be loaded. */
  fetcher: (after: string | undefined) => Promise<Page<T> | undefined>,
  options: {
    paginationField: string;
    dependency?: Accessor<unknown>;
  }
): [
  data: Accessor<T[]>,
  options: {
    initialLoading: Accessor<boolean>;
    setEl: (el: Element) => void;
    after: Accessor<string | undefined>;
    end: Accessor<boolean>;
    reset: () => Promise<void>;
    clear: () => void;
    mutate: Setter<Page<T> | undefined>;
  },
] {
  const [data, setData] = createSignal<T[]>([]);
  const [initialLoading, setInitialLoading] = createSignal(true);
  const [after, setAfter] = createSignal<string | undefined>(undefined);
  const [end, setEnd] = createSignal(false);
  const loadPage = async ({ after }: { after: string | undefined }): Promise<Page<T>> => {
    const page = await fetcher(after);
    if (page) {
      return page;
    }

    // The next page can't be loaded when the item that it starts after was just deleted. What is loaded stays.
    return (after && contents.latest) || { data: [], hasMore: false };
  };
  const [contents, { mutate, refetch }] = createResource(
    () => ({ trigger: true, after: after(), dependency: options.dependency?.() }),
    loadPage
  );

  if (options.dependency) {
    createEffect(
      on(
        options.dependency,
        () => {
          batch(() => {
            setData([]);
            setInitialLoading(true);
            setEnd(false);
            setAfter(undefined);
          });
        },
        { defer: true }
      )
    );
  }

  let observedElement: Element | null = null;
  let io: IntersectionObserver | null = null;

  onMount(() => {
    io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && entry.isIntersecting && !end() && !contents.loading) {
          const data = contents.latest?.data;
          if (data?.length) {
            // @ts-expect-error
            setAfter(data[data.length - 1][options.paginationField]);
          }
        }
      },
      {
        threshold: 0.1,
      }
    );

    if (observedElement && io) {
      io.observe(observedElement);
    }

    onCleanup(() => {
      io?.disconnect();
      io = null;
    });
  });

  createEffect(() => {
    if (contents.loading) return;

    const content = contents.latest;
    if (!content) return;

    setInitialLoading(false);
    batch(() => {
      // A list that was at its end can get more than it shows, when a change made elsewhere brings many in.
      setEnd(!content.hasMore);
      setData(content.data);

      /*
       ** Wait for DOM to update before checking visibility
       ** Use requestAnimationFrame to ensure we're after the next paint
       */
      requestAnimationFrame(() => {
        checkVisibilityAndLoadMore();
      });
    });
  });

  const checkVisibilityAndLoadMore = () => {
    if (observedElement && !end() && !contents.loading) {
      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];

          if (entry.isIntersecting) {
            const data = contents.latest?.data;
            if (data?.length) {
              // @ts-expect-error
              setAfter(data[data.length - 1][options.paginationField]);
            }
          }

          observer.disconnect();
        },
        {
          threshold: [0.1],
        }
      );

      observer.observe(observedElement);

      onCleanup(() => {
        observer.disconnect();
      });
    }
  };

  const setEl = (el: Element) => {
    if (io && observedElement) {
      io.unobserve(observedElement);
    }

    observedElement = el;

    if (io && el) {
      io.observe(el);
    }

    onCleanup(() => {
      if (io && el) io.unobserve(el);
    });
  };

  const reset = async () => {
    // One batch, so the list sees "loading again" together with the cleared data instead of every item leaving.
    batch(() => {
      setData([]);
      setInitialLoading(true);
      setEnd(false);
    });

    if (after() !== undefined) {
      setAfter(undefined);
    } else {
      await refetch();
    }
  };

  const clear = () => {
    batch(() => {
      mutate(undefined);
      setData([]);
      setInitialLoading(false);
      setEnd(true);
    });
  };

  return [
    data,
    {
      initialLoading,
      setEl,
      after,
      end,
      mutate,
      reset,
      clear,
    },
  ];
}
