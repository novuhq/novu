import { expect } from 'chai';
import { copyEach } from './copy-each';

/** A promise the test settles by hand. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

describe('copyEach', () => {
  it('reports each item once it is saved, each once, and resolves when every copy is done', async () => {
    const reported: string[] = [];

    await copyEach(
      ['layout-a', 'layout-b'],
      async (_id, saved) => {
        saved();
        saved();
      },
      (id) => reported.push(id)
    );

    expect(reported).to.have.members(['layout-a', 'layout-b']);
    expect(reported).to.have.length(2);
  });

  it('reports an item saved before a later step of its copy failed, and throws that failure', async () => {
    const reported: string[] = [];
    const translationsFailed = new Error('translations failed');

    const error = await copyEach(
      ['layout-a'],
      async (_id, saved) => {
        saved();
        throw translationsFailed;
      },
      (id) => reported.push(id)
    ).catch((caught: unknown) => caught);

    expect(error).to.equal(translationsFailed);
    expect(reported).to.deep.equal(['layout-a']);
  });

  it('waits for a copy still running when another one failed, reports it once saved, and leaves out the failed one', async () => {
    const reported: string[] = [];
    const notSyncable = new Error('layout-a is not syncable');
    const layoutB = deferred();
    let finished = false;

    const copying = copyEach(
      ['layout-a', 'layout-b'],
      async (id, saved) => {
        if (id === 'layout-a') {
          throw notSyncable;
        }

        await layoutB.promise;
        saved();
      },
      (id) => reported.push(id)
    );
    copying.then(
      () => {
        finished = true;
      },
      () => {
        finished = true;
      }
    );

    await new Promise((resolve) => setImmediate(resolve));
    expect(finished).to.equal(false);

    layoutB.resolve();
    const error = await copying.catch((caught: unknown) => caught);

    expect(error).to.equal(notSyncable);
    expect(reported).to.deep.equal(['layout-b']);
  });

  it('throws the failure that happened first, as Promise.all would, once every copy is done', async () => {
    const layoutAFailed = new Error('layout-a failed');
    const layoutBFailed = new Error('layout-b failed');
    const layoutA = deferred();
    let layoutAFinished = false;

    const copying = copyEach(
      ['layout-a', 'layout-b'],
      async (id) => {
        if (id === 'layout-b') {
          throw layoutBFailed;
        }

        await layoutA.promise;
        layoutAFinished = true;
        throw layoutAFailed;
      },
      () => {}
    );
    layoutA.resolve();

    expect(await copying.catch((caught: unknown) => caught)).to.equal(layoutBFailed);
    expect(layoutAFinished).to.equal(true);
  });
});
