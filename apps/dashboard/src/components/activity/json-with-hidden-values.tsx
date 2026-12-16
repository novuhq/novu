import { Fragment, useMemo } from 'react';
import { HiddenValue } from '@/components/data-privacy/hidden-value';
import { splitHiddenJsonValues } from './hidden-json-values';

/** JSON text as written, each value Hide replaced drawn as the Hidden value chip in place, its key kept. */
export function JsonWithHiddenValues({ text }: { text: string }) {
  const parts = useMemo(() => splitHiddenJsonValues(text), [text]);

  return (
    <>
      {parts.map((part, index) =>
        part.type === 'hidden' ? <HiddenValue key={index} /> : <Fragment key={index}>{part.text}</Fragment>
      )}
    </>
  );
}
