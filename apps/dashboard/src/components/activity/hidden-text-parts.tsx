import { Fragment } from 'react';
import { HiddenValue } from '@/components/data-privacy/hidden-value';
import type { HiddenTextPart } from './hidden-json-values';

/** Text as written, each value Hide replaced in it drawn as the Hidden value chip in place. */
export function HiddenTextParts({ parts }: { parts: readonly HiddenTextPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.type === 'hidden' ? <HiddenValue key={index} /> : <Fragment key={index}>{part.text}</Fragment>
      )}
    </>
  );
}
