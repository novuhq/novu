import { Accessor, batch, createEffect, createResource, createSignal, onCleanup, onMount, Setter } from 'solid-js';

type Page<T> = { data: T[]; hasMore: boolean };

export function createInfiniteScroll<T>(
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
    reloadFirstPage: () => Promise<void>;
    mutate: Setter<Page<T> | undefined>;
  },
] {
  const [data, setData] = createSignal<T[]>([]);
  const [initialLoading, setInitialLoading] = createSignal(true);
  const [after, setAfter] = createSignal<string | undefined>(undefined);
  const [end, setEnd] = createSignal(false);
  const [reload, setReload] = createSignal<{ keep?: Page<T> }>();
  const [contents, { mutate, refetch }] = createResource(
    () => ({ trigger: true, after: after(), dependency: options.dependency?.(), reload: reload() }),
    async (params) => {
      const keep = params.reload?.keep;
      if (params.reload) params.reload.keep = undefined;

      return (await fetcher(params.after)) ?? keep ?? { data: [], hasMore: false };
    }
  );

  let observedElement: Element | null = null;
  let io: IntersectionObserver | null = null;

  onMount(() => {
    io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && entry.isIntersecting && !end() && !contents.loading) {
          const data = contents.latest?.data;
          if (data) {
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
      if (!content.hasMore) setEnd(true);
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
            if (data) {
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

  const reloadFirstPage = async () => {
    batch(() => {
      setReload({ keep: { data: data(), hasMore: !end() } });
      setEnd(false);
      setAfter(undefined);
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
      reloadFirstPage,
    },
  ];
}
