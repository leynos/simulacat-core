/**
 * @file Check command completion against StarFX dispatch and storage.
 *
 * Dispatch through the comment adapter and inspect the stored row. A simulated
 * table failure checks that the caller receives a failure when persistence
 * cannot be confirmed.
 */
import {expect, it, spyOn} from 'bun:test';
import {dispatchComment} from '../src/store/comment-dispatch.ts';
import {CommentDomainError} from '../src/store/comment-domain.ts';
import type {Comment} from '../src/store/comments.ts';
import type {ExtendedSimulationStore} from '../src/store/index.ts';
import {seed, start} from './reply-fixtures.ts';

/** Dispatch through the typed action-envelope result port. */
async function dispatch(store: ExtendedSimulationStore, comment: Comment) {
  return dispatchComment(store, {kind: 'issue', comment});
}

it('completes each command once and preserves the stored row on duplicate creation', async () => {
  const {server} = await start({});
  try {
    const store = server.simulationStore;
    const created = await dispatch(store, seed);
    const duplicate = await dispatch(store, {...seed, body: 'replacement'});
    const rows = store.schema.issueComments.selectTableAsList(store.store.getState());
    expect(rows).toEqual([seed]);
    expect(created).toEqual({ok: true, comment: seed});
    const success = created;
    if (!success.ok) throw new Error('Expected a persisted comment');
    expect(rows[0]).toBe(success.comment);
    const rejection = duplicate;
    if (rejection.ok) throw new Error('Expected a rejected duplicate');
    expect(rejection.error).toBeInstanceOf(CommentDomainError);
    expect(rejection.error).toMatchObject({reason: 'duplicate-id'});
  } finally {
    await server.ensureClose();
  }
});

it('reports write failure when the table updater leaves no persisted row', async () => {
  const {server} = await start({});
  const store = server.simulationStore;
  const table = store.schema.issueComments;
  // A completed update without persistence must not acknowledge the submitted payload.
  const add = spyOn(table, 'add').mockImplementation(() => () => {});
  try {
    const result = await dispatch(store, seed);
    expect(add).toHaveBeenCalledTimes(1);
    expect(table.selectTableAsList(store.store.getState())).toEqual([]);
    expect(result).toEqual({ok: false, error: {kind: 'write-failure'}});
  } finally {
    add.mockRestore();
    await server.ensureClose();
  }
});

it('reports an unset result when StarFX returns without publishing an outcome', async () => {
  const {server} = await start({});
  const store = server.simulationStore;
  const dispatch = spyOn(store.store, 'dispatch').mockImplementation(async () => {});
  try {
    const result = await dispatchComment(store, {kind: 'issue', comment: seed});
    expect(result).toEqual({ok: false, error: {kind: 'unset-result'}});
    expect(store.schema.issueComments.selectTableAsList(store.store.getState())).toEqual([]);
  } finally {
    dispatch.mockRestore();
    await server.ensureClose();
  }
});
