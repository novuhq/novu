import { Fragment } from 'react';
import { HiddenValue } from './hidden-value';

/** A run of text as written, or a value Hide replaced, to draw as the Hidden value chip. */
export type HiddenTextPart = { type: 'text'; text: string } | { type: 'hidden' };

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
