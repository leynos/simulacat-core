/** @file Store-level tests for shared comment creation actions. */
import {describe, expect, it, spyOn} from 'bun:test';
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
