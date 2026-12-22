/**
 * @file Check command completion against StarFX dispatch and storage.
 *
 * Dispatch through the comment adapter and inspect the stored row. A simulated
 * table failure checks that the caller receives a failure when persistence
 * cannot be confirmed.
 */
import {expect, it, spyOn} from 'bun:test';
import {commentResultPort, type CommentResultSlot} from '../src/store/actions/comment.ts';
import {dispatchComment} from '../src/store/comment-dispatch.ts';
import {CommentDomainError} from '../src/store/comment-domain.ts';
import type {Comment} from '../src/store/comments.ts';
import type {ExtendedSimulationStore} from '../src/store/index.ts';
import {commentsSchema} from '../src/rest/comment-options.ts';
import {seed, start} from './reply-fixtures.ts';

/** Dispatch through the typed action-envelope result port. */
async function dispatch(store: ExtendedSimulationStore, comment: Comment) {
  return dispatchComment(store, {kind: 'issue', comment});
}

it('StarFX dispatch omits both success and rejection results from the thunk', async () => {
  const {server} = await start({});
  try {
    const {store, actions, schema} = server.simulationStore;
    const create = actions.createComment({kind: 'issue', comment: seed});
    expect(await store.dispatch(create)).toBeUndefined();
    expect(schema.issueComments.selectTableAsList(store.getState())).toEqual([seed]);
    const duplicate = actions.createComment({kind: 'issue', comment: {...seed, body: 'replacement'}});
    // Confirm the thunk actually ran even though dispatch discarded its result.
    const slot: CommentResultSlot = {};
    Object.defineProperty(duplicate, commentResultPort, {value: slot});
    expect(await store.dispatch(duplicate)).toBeUndefined();
    expect(slot.result).toMatchObject({ok: false, error: {reason: 'duplicate-id'}});
    expect(schema.issueComments.selectTableAsList(store.getState())).toEqual([seed]);
  } finally {
    await server.ensureClose();
  }
});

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

it('rejects an empty body before a direct command can persist a row', async () => {
  const {server} = await start({});
  try {
    const store = server.simulationStore;
    const result = await dispatch(store, {...seed, body: ''});
    expect(result).toMatchObject({ok: false, error: {reason: 'invalid-command'}});
    expect(store.schema.issueComments.selectTableAsList(store.store.getState())).toEqual([]);
  } finally {
    await server.ensureClose();
  }
});

it('rejects empty bodies in both seed families', () => {
  for (const family of ['issueComments', 'reviewComments']) {
    const result = commentsSchema.safeParse({[family]: [{...seed, body: ''}]});
    expect(result.success).toBe(false);
  }
});
