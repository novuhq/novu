/**
 * @vitest-environment jsdom
 */
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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

// The keyboard tests drive every update through act(), so React applies it before each check.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

function mount(onSelect: (value: string) => void, onToggle: (group: string) => void): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  container = element;
  root = createRoot(element);
  act(() =>
    root?.render(
      <MultiFilterContent
        inputRef={createRef<HTMLInputElement>()}
        title="Event"
        options={OPTIONS}
        selectedValues={new Set()}
        onSelect={onSelect}
        onClear={() => undefined}
        searchQuery=""
        onSearchChange={() => undefined}
        size="small"
        groupSelection={{ stateOf: () => false, onToggle }}
      />
    )
  );

  return element;
}

function find<T extends HTMLElement>(within: HTMLElement, selector: string): T {
  const element = within.querySelector<T>(selector);

  if (!element) {
    throw new Error(`No ${selector}`);
  }

  return element;
}

function highlightFirstOption(): void {
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
}

/** Presses Enter on an element as a browser does: a button whose key no handler stopped is clicked. */
function pressEnter(target: HTMLElement): void {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

  act(() => {
    target.focus();
    target.dispatchEvent(event);

    if (!event.defaultPrevented && target instanceof HTMLButtonElement) {
      target.click();
    }
  });
}

describe('multi filter keyboard', () => {
  // jsdom has no scrollIntoView, which the arrow keys call to keep the highlighted option in view.
  const scrollIntoView = Element.prototype.scrollIntoView;

  beforeAll(() => {
    Element.prototype.scrollIntoView = () => undefined;
  });

  afterAll(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  it('leaves Enter on a focused group heading to the heading, also with an option highlighted', () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    const element = mount(onSelect, onToggle);

    highlightFirstOption();
    pressEnter(find<HTMLButtonElement>(element, 'button[aria-pressed]'));

    expect(onToggle).toHaveBeenCalledWith('Integrations');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('picks the highlighted option on Enter in the search box', () => {
    const onSelect = vi.fn();
    const element = mount(onSelect, vi.fn());

    highlightFirstOption();
    pressEnter(find<HTMLInputElement>(element, 'input'));

    expect(onSelect).toHaveBeenCalledWith('integration.created');
  });
});
