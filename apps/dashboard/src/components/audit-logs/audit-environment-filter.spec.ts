import { describe, expect, it } from 'vitest';
import {
  ALL_ENVIRONMENTS,
  checkedEnvironmentsOf,
  nextEnvironmentsOf,
  scopeOptionsOf,
} from './audit-environment-filter';

describe('audit Scope filter', () => {
  it('lists All scopes and Organization first, then each environment under an Environments heading', () => {
    expect(
      scopeOptionsOf([
        { _id: 'dev', name: 'Development' },
        { _id: 'prod', name: 'Production' },
      ])
    ).toEqual([
      { value: ALL_ENVIRONMENTS, label: 'All scopes' },
      { value: 'organization', label: 'Organization' },
      { value: 'dev', label: 'Development', group: 'Environments' },
      { value: 'prod', label: 'Production', group: 'Environments' },
    ]);
  });

  it('shows All scopes ticked when nothing is chosen', () => {
    expect(checkedEnvironmentsOf([])).toEqual([ALL_ENVIRONMENTS]);
    expect(checkedEnvironmentsOf(['prod', 'organization'])).toEqual(['prod', 'organization']);
  });

  it('puts Organization or an environment in the place of All scopes', () => {
    expect(nextEnvironmentsOf([], [ALL_ENVIRONMENTS, 'prod'])).toEqual(['prod']);
    expect(nextEnvironmentsOf(['prod'], ['prod', 'organization'])).toEqual(['prod', 'organization']);
  });

  it('goes back to all scopes when All scopes is ticked, or the last choice is cleared', () => {
    expect(nextEnvironmentsOf(['prod', 'organization'], ['prod', 'organization', ALL_ENVIRONMENTS])).toEqual([]);
    expect(nextEnvironmentsOf(['prod'], [])).toEqual([]);
  });

  it('keeps all scopes when All scopes, already ticked, is clicked', () => {
    expect(nextEnvironmentsOf([], [])).toEqual([]);
  });
});
