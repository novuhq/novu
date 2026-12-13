import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RiArrowRightSLine, RiExternalLinkLine } from 'react-icons/ri';
import { describe, expect, it } from 'vitest';
import { LinkButton, Icon as LinkButtonIcon } from './button-link';

const cases: Array<{ name: string; element: ReactElement; expected: RegExp }> = [
  {
    name: 'an asChild link with its icon inside, next to the empty icon slots',
    element: (
      <LinkButton asChild>
        <a href="https://docs.novu.co">
          Migration guide
          <LinkButtonIcon as={RiExternalLinkLine} />
        </a>
      </LinkButton>
    ),
    expected: /^<a href="https:\/\/docs\.novu\.co" class="[^"]+">Migration guide<svg[^>]*>.*<\/svg><\/a>$/,
  },
  {
    name: 'an asChild link with text only',
    element: (
      <LinkButton asChild>
        <a href="/usage">Edit limits</a>
      </LinkButton>
    ),
    expected: /^<a href="\/usage" class="[^"]+">Edit limits<\/a>$/,
  },
  {
    name: 'a button with several ordinary children and a trailing icon',
    element: (
      <LinkButton trailingIcon={RiArrowRightSLine}>
        <span>Review</span>
        <span>setting</span>
      </LinkButton>
    ),
    expected: /^<button class="[^"]+"><span>Review<\/span><span>setting<\/span><svg[^>]*>.*<\/svg><\/button>$/,
  },
];

describe('LinkButton', () => {
  it.each(cases)('renders $name', ({ element, expected }) => {
    expect(renderToStaticMarkup(element)).toMatch(expected);
  });
});
