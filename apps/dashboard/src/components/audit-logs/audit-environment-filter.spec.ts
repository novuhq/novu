import { describe, expect, it } from 'vitest';
import { ALL_ENVIRONMENTS, checkedEnvironmentsOf, nextEnvironmentsOf } from './audit-environment-filter';

describe('audit Environment filter', () => {
  it('shows All environments ticked when nothing is chosen', () => {
    expect(checkedEnvironmentsOf([])).toEqual([ALL_ENVIRONMENTS]);
    expect(checkedEnvironmentsOf(['prod', 'organization'])).toEqual(['prod', 'organization']);
  });

  it('puts an environment or Organization in the place of All environments', () => {
    expect(nextEnvironmentsOf([], [ALL_ENVIRONMENTS, 'prod'])).toEqual(['prod']);
    expect(nextEnvironmentsOf(['prod'], ['prod', 'organization'])).toEqual(['prod', 'organization']);
  });

  it('goes back to every environment when All environments is ticked, or the last choice is cleared', () => {
    expect(nextEnvironmentsOf(['prod', 'organization'], ['prod', 'organization', ALL_ENVIRONMENTS])).toEqual([]);
    expect(nextEnvironmentsOf(['prod'], [])).toEqual([]);
  });

  it('keeps every environment when All environments, already ticked, is clicked', () => {
    expect(nextEnvironmentsOf([], [])).toEqual([]);
  });
});
