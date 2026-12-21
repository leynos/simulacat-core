/**
 * @file Store-level tests for shared comment creation actions.
 *
 * Dispatch creation commands against a seeded simulation and inspect the StarFX
 * tables. Compare direct writes with HTTP requests to catch ID conflicts and
 * invalid relationships.
 */
import {describe, expect, it, spyOn} from 'bun:test';
import type {CreateCommentCommand} from '../src/store/actions/comment.ts';
import {dispatchComment} from '../src/store/comment-dispatch.ts';
import {CommentDomainError} from '../src/store/comment-domain.ts';
import type {ExtendedSimulationStore} from '../src/store/index.ts';
import {simulation} from '../src/index.ts';

const initialState = {
  users: [{id: 7, login: 'mona', organizations: []}],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'widgets'}],
  branches: [],
  issues: [{owner: 'acme', repo: 'widgets', number: 123, title: 'Test'}],
  blobs: []
};
const seeded = {
  owner: 'acme',
  repo: 'widgets',
  number: 123,
  id: 5001,
  author: {id: 7, login: 'mona', type: 'User'},
  body: 'Seed',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
};

describe('shared comment store action', () => {
  it('seeds each family and dispatches an isolated persisted creation', async () => {
    const server = await simulation({
      initialState,
      comments: {issueComments: [seeded]},
      extend: {extendStore: {logs: true}}
    }).listen(0);
    const actions = spyOn(console, 'dir').mockImplementation(() => {});
    try {
      const store = server.simulationStore;
      const before = store.store.getState();
      expect(store.schema.issueComments.selectTableAsList(before)).toHaveLength(1);
      const created = {...seeded, id: 5002, body: 'Created'};
      await store.store.dispatch(store.actions.createComment({kind: 'issue', comment: created}));
      expect(actions).not.toHaveBeenCalled();
      const after = store.store.getState();
      expect(store.schema.issueComments.selectTableAsList(after).map((item) => item.id)).toEqual([5001, 5002]);
      expect(store.schema.reviewComments.selectTableAsList(after)).toEqual([]);
      expect(store.schema.issueComments.selectTableAsList(before)).toHaveLength(1);
    } finally {
      actions.mockRestore();
      await server.ensureClose();
    }
  });
});

it('reserves distinct HTTP IDs after a direct store write', async () => {
  const server = await simulation({
    initialState,
    comments: {issueComments: [seeded], bearerUsers: [{token: 'test', login: 'mona'}]}
  }).listen(0);
  try {
    const store = server.simulationStore;
    await store.store.dispatch(store.actions.createComment({kind: 'issue', comment: {...seeded, id: 5002}}));
    const post = async () => {
      const response = await fetch(`http://localhost:${server.port}/repos/acme/widgets/issues/123/comments`, {
        method: 'POST',
        headers: {authorization: 'Bearer test', 'content-type': 'application/json'},
        body: JSON.stringify({body: 'New'})
      });
      expect(response.status).toBe(201);
      const row = await response.json();
      return row.id;
    };
    const ids = await Promise.all([post(), post()]);
    expect(ids.toSorted()).toEqual([5003, 5004]);
    expect(store.schema.issueComments.selectTableAsList(store.store.getState())).toHaveLength(4);
  } finally {
    await server.ensureClose();
  }
});

/** Assert that dispatch completes with exactly one specific domain rejection. */
async function expectRejection(
  store: ExtendedSimulationStore,
  command: CreateCommentCommand,
  reason: CommentDomainError['reason']
) {
  const result = await dispatchComment(store, command);
  if (result.ok) throw new Error(`Expected rejection for ${reason}`);
  expect(result.error).toBeInstanceOf(CommentDomainError);
  expect(result.error).toMatchObject({reason});
}

it('rejects invalid comment relationships through the shared action', async () => {
  const server = await simulation({initialState, comments: {issueComments: [seeded]}}).listen(0);
  try {
    const store = server.simulationStore;
    const attempt = (comment: CreateCommentCommand['comment'], reason: CommentDomainError['reason']) =>
      expectRejection(store, {kind: 'issue', comment}, reason);
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    try {
      // SAFETY: model a JavaScript caller bypassing the TypeScript command signature.
      await store.store.dispatch(store.actions.createComment(null as never));
      await attempt({...seeded, id: 5002, number: 999, body: 'private-comment-sentinel'}, 'unknown-target');
      await attempt({...seeded, id: 5002, author: {...seeded.author, id: 999}}, 'unknown-author');
      await attempt({...seeded, id: 5002, inReplyToId: 5001}, 'invalid-root');
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
    expect(store.schema.issueComments.selectTableAsList(store.store.getState())).toHaveLength(1);
  } finally {
    await server.ensureClose();
  }
});

it('rejects an orphan review reply through the shared action', async () => {
  const {initialState: completeInitialState, seed} = await import('./reply-fixtures.ts');
  const server = await simulation({initialState: completeInitialState, comments: {reviewComments: [seed]}}).listen(0);
  try {
    const store = server.simulationStore;
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expectRejection(
        store,
        {
          kind: 'review',
          comment: {...seed, id: 5002, inReplyToId: 999, body: 'private-review-sentinel'}
        },
        'unknown-root'
      );
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
    expect(store.schema.reviewComments.selectTableAsList(store.store.getState())).toHaveLength(1);
  } finally {
    await server.ensureClose();
  }
});

it('selects discussion pages and nested roots without Express', async () => {
  const {seed} = await import('./reply-fixtures.ts');
  const {resolveReplyRoot} = await import('../src/store/comment-domain.ts');
  const {selectCommentPage} = await import('../src/store/comment-query.ts');
  const child = {...seed, id: 5002, inReplyToId: 5001, updatedAt: '2026-01-02T00:00:00Z'};
  const model = {
    users: [],
    repositories: [],
    issues: [],
    pullRequests: [],
    issueComments: [],
    reviewComments: [seed, child]
  };
  const target = {owner: 'acme', repo: 'widgets', number: 123};
  expect(resolveReplyRoot(model, target, child.id)).toBe(seed.id);
  const timed = model.reviewComments.map((row) => ({row, updatedMs: Date.parse(row.updatedAt)}));
  expect(selectCommentPage(timed, {target, offset: 0, limit: 1})).toMatchObject({
    rows: [{id: seed.id}],
    hasNext: true
  });
  expect(selectCommentPage(timed, {target, offset: 0, limit: 2, since: Date.parse(seed.updatedAt)})).toMatchObject({
    rows: [{id: child.id}],
    hasNext: false
  });
});

it('validates comment seeds during direct extendStore construction', async () => {
  const {githubInitialStoreSchema} = await import('../src/store/entities.ts');
  const {extendStore} = await import('../src/store/index.ts');
  const parsed = githubInitialStoreSchema.parse(initialState);
  const seeds = {issueComments: [seeded], reviewComments: []};
  expect(extendStore(parsed, undefined, seeds).schema).toBeDefined();
  expect(() => extendStore(parsed, undefined, {...seeds, issueComments: [{...seeded, number: 999}]})).toThrow(
    'Unknown issue comment target'
  );
  expect(() =>
    extendStore(parsed, undefined, {...seeds, issueComments: [{...seeded, author: {...seeded.author, id: 99}}]})
  ).toThrow('Unknown comment author');
  expect(() => extendStore(parsed, undefined, {...seeds, issueComments: [seeded, seeded]})).toThrow(
    'Duplicate comment ID'
  );
});

it('returns a safe duplicate-ID failure without replacing the original row', async () => {
  const server = await simulation({initialState, comments: {issueComments: [seeded]}}).listen(0);
  const errors = spyOn(console, 'error').mockImplementation(() => {});
  try {
    const store = server.simulationStore;
    const duplicate = {...seeded, body: 'private-duplicate-sentinel'};
    await store.store.dispatch(store.actions.createComment({kind: 'issue', comment: duplicate}));
    const rows = store.schema.issueComments.selectTableAsList(store.store.getState());
    expect(rows).toEqual([seeded]);
    expect(errors).not.toHaveBeenCalled();
  } finally {
    errors.mockRestore();
    await server.ensureClose();
  }
});

it('validates comment relationships against caller replacement tables', async () => {
  const {githubInitialStoreSchema} = await import('../src/store/entities.ts');
  const {extendStore} = await import('../src/store/index.ts');
  const replacement = extendStore(githubInitialStoreSchema.parse(initialState), undefined, {
    issueComments: [seeded],
    reviewComments: []
  });
  const server = await simulation({
    initialState: {...initialState, users: []},
    comments: {issueComments: [seeded]},
    extend: {extendStore: {schema: replacement.schema}}
  }).listen(0);
  try {
    const {schema, store} = server.simulationStore;
    expect(schema.issueComments.selectTableAsList(store.getState())).toEqual([seeded]);
  } finally {
    await server.ensureClose();
  }
  expect(() =>
    simulation({
      initialState,
      comments: {issueComments: [seeded]},
      extend: {
        extendStore: {
          schema: ({slice}) => ({
            ...replacement.schema({slice}),
            users: slice.table({initialState: {}})
          })
        }
      }
    })
  ).toThrow('Unknown comment author');
});

it('does not acknowledge a reserved ID taken by an identical direct write', async () => {
  const server = await simulation({
    initialState,
    comments: {
      issueComments: [seeded],
      bearerUsers: [{token: 'test', login: 'mona'}],
      now: seeded.createdAt
    }
  }).listen(0);
  const store = server.simulationStore;
  const dispatch = store.store.dispatch.bind(store.store);
  let intercepted = false;
  const interception = spyOn(store.store, 'dispatch').mockImplementation(async (action) => {
    if (intercepted || Array.isArray(action)) return dispatch(action);
    if (action.type === 'createComment') {
      intercepted = true;
      await dispatch(store.actions.createComment({kind: 'issue', comment: {...seeded, id: 5002, body: 'Same'}}));
    }
    return dispatch(action);
  });
  try {
    const response = await fetch(`http://localhost:${server.port}/repos/acme/widgets/issues/123/comments`, {
      method: 'POST',
      headers: {authorization: 'Bearer test', 'content-type': 'application/json'},
      body: JSON.stringify({body: 'Same'})
    });
    expect(intercepted).toBe(true);
    expect(response.status).toBe(409);
    const metrics = await fetch(`http://localhost:${server.port}/metrics`);
    expect(await metrics.text()).toContain('simulacat_comment_writes_total{family="issue",outcome="conflict"} 1');
    expect(await response.json()).toEqual({message: 'Comment write failed'});
    expect(store.schema.issueComments.selectTableAsList(store.store.getState()).map((row) => row.id)).toEqual([
      5001, 5002
    ]);
  } finally {
    interception.mockRestore();
    await server.ensureClose();
  }
});
