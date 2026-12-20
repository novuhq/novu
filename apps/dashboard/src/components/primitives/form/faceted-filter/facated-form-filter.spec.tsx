/**
 * @vitest-environment jsdom
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FacetedFormFilter } from './facated-form-filter';
import type { FilterOption } from './types';

const OPTIONS: FilterOption[] = [
  'integration.created',
  'integration.updated',
  'integration.deleted',
  'vercel.connected',
  'vercel.disconnected',
].map((value) => ({ value, label: value, group: 'Integrations' }));

function buttonOf(selected: string[], selectedLabels?: string[]): string {
  return renderToStaticMarkup(
    <FacetedFormFilter title="Event" options={OPTIONS} selected={selected} selectedLabels={selectedLabels} />
  );
}

describe('faceted filter button', () => {
  it('counts the ticked options when it names more than two things', () => {
    // A group picked whole, then one option unticked: the kind `vercel.*` names two ticked options.
    const html = buttonOf(
      ['integration.created', 'integration.updated', 'vercel.connected', 'vercel.disconnected'],
      ['vercel.*', 'integration.created', 'integration.updated']
    );

    expect(html).toContain('4 selected');
  });

  it('names what it is given when that is two things or fewer', () => {
    const html = buttonOf(
      OPTIONS.map((option) => option.value),
      ['Integrations']
    );

    expect(html).toContain('Integrations');
    expect(html).not.toMatch(/\d+ selected/);
  });

  it('counts every picked value of a filter without names of its own, also one its options do not list yet', () => {
    expect(buttonOf(['integration.created', 'integration.updated', 'not.loaded.yet'])).toContain('3 selected');
  });
});
