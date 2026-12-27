import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RiEyeLine } from 'react-icons/ri';
import { describe, expect, it } from 'vitest';
import { AddButton } from './add-button';
import { DeleteButton } from './delete-button';
import { EditButton } from './edit-button';
import { IconButton } from './icon-button';
import { TooltipProvider } from './tooltip';

const cases: Array<{ name: string; element: ReactElement; expected: string }> = [
  { name: 'the default Add tooltip', element: <AddButton />, expected: 'Add' },
  { name: 'the default Edit tooltip', element: <EditButton />, expected: 'Edit' },
  { name: 'the default Delete tooltip', element: <DeleteButton />, expected: 'Delete' },
  { name: 'a custom tooltip', element: <IconButton icon={RiEyeLine} tooltip="Show" />, expected: 'Show' },
  {
    name: 'the caller aria-label over the tooltip',
    element: <DeleteButton aria-label="Delete email" />,
    expected: 'Delete email',
  },
  {
    name: 'the tooltip when the caller aria-label is undefined',
    element: <DeleteButton aria-label={undefined} />,
    expected: 'Delete',
  },
];

describe('IconButton', () => {
  it.each(cases)('is named by $name', ({ element, expected }) => {
    expect(renderToStaticMarkup(<TooltipProvider>{element}</TooltipProvider>)).toContain(`aria-label="${expected}"`);
  });
});
