import { expect } from 'chai';

// Fails on purpose, to show that one failing test in one E2E lane fails the PR check. Never merge this.
describe('E2E lane failure demo #novu-v2', () => {
  it('fails on purpose', () => {
    expect('this lane').to.equal('red');
  });
});
