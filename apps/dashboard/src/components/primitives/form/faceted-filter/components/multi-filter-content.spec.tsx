/**
 * @vitest-environment jsdom
 */
import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FilterGroupSelection, FilterOption } from '../types';
import { MultiFilterContent } from './multi-filter-content';

const OPTIONS: FilterOption[] = [
  { value: 'integration.created', label: 'integration.created', group: 'Integrations' },
  { value: 'integration.updated', label: 'integration.updated', group: 'Integrations' },
  { value: 'member.invited', label: 'member.invited', group: 'Members and roles' },
];

function render(groupSelection?: FilterGroupSelection): string {
  return renderToStaticMarkup(
    <MultiFilterContent
      inputRef={createRef<HTMLInputElement>()}
      title="Event"
      options={OPTIONS}
      selectedValues={new Set(['integration.created'])}
      onSelect={() => undefined}
      onClear={() => undefined}
      searchQuery=""
      onSearchChange={() => undefined}
      size="small"
      groupSelection={groupSelection}
    />
  );
}

describe('multi filter group headings', () => {
  it('draws plain headings when groups are not picked whole', () => {
    expect(render()).not.toContain('aria-pressed');
  });

  it('makes each heading a toggle that says how much of its group is picked', () => {
    const html = render({
      stateOf: (group) => (group === 'Integrations' ? 'indeterminate' : false),
      onToggle: () => undefined,
    });

    expect(html.match(/aria-pressed=/g)).toHaveLength(2);
    expect(html).toContain('aria-pressed="mixed"');
    expect(html).toContain('aria-pressed="false"');
  });
});
