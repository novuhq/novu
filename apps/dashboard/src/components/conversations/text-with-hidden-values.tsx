import { Fragment } from 'react';
import { HiddenValue } from '@/components/data-privacy/hidden-value';
import { splitHiddenText } from './conversation-hidden-text';

/** A line as written, each value Hide replaced in it drawn as the Hidden value chip in place. */
export function TextWithHiddenValues({ text }: { text: string }) {
  return (
    <>
      {splitHiddenText(text).map((part, index) =>
        part.type === 'hidden' ? <HiddenValue key={index} /> : <Fragment key={index}>{part.text}</Fragment>
      )}
    </>
  );
}
