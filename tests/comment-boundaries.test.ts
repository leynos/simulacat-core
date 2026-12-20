/** @file Verify read-only comment routes and listener-local write counters. */
import {expect, it, spyOn} from 'bun:test';
import {simulation} from '../src/index.ts';
import {base, bearerUsers, headers, initialState, seed, start} from './reply-fixtures.ts';

const path = `${base}/issues/123/comments`;
const post = {method: 'POST', headers, body: JSON.stringify({body: 'private-sentinel'})};

it('lists and reads individual rows without dispatching a creation or reserving IDs', async () => {
  const {server, url} = await start({issueComments: [seed], reviewComments: [seed], bearerUsers});
  const {actions, schema, store} = server.simulationStore;
  const create = spyOn(actions, 'createComment');
  try {
    const before = store.getState();
    for (const route of [
      path,
      `${base}/issues/comments/5001`,
      `${base}/pulls/123/comments`,
      `${base}/pulls/comments/5001`
    ]) {
      const result = await fetch(url + route);
      expect(result.status).toBe(200);
    }
    expect(create).not.toHaveBeenCalled();
    const after = store.getState();
    expect(schema.issueComments.selectTable(after)).toBe(schema.issueComments.selectTable(before));
    expect(schema.reviewComments.selectTable(after)).toBe(schema.reviewComments.selectTable(before));
    for (const route of [path, `${base}/pulls/123/comments/5001/replies`]) {
      const response = await fetch(url + route, post);
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({id: 5002});
    }
  } finally {
    create.mockRestore();
    await server.ensureClose();
  }
});

it('counts completed writes and observer failures without reflecting private data', async () => {
  const faults = (['before', 'after'] as const).map((phase) => ({
    method: 'POST' as const,
    path,
    times: 1,
    phase,
    status: 503
  }));
  const server = await simulation({
    initialState,
    comments: {bearerUsers, faults},
    onRequest() {
      throw new Error('observer-sentinel');
    }
  }).listen(0);
  const url = `http://localhost:${server.port}`;
  try {
    const refused = await fetch(url + path, {...post, headers: {...headers, authorization: 'Bearer missing'}});
    expect(refused.status).toBe(401);
    for (const expected of [503, 503, 201]) {
      const response = await fetch(url + path, post);
      expect(response.status).toBe(expected);
    }
    const response = await fetch(url + '/metrics');
    const metrics = await response.text();
    const lines = metrics.split('\n');
    expect(lines).toContain('# TYPE simulacat_comment_writes_total counter');
    expect(lines).toContain('# TYPE simulacat_observer_failures_total counter');
    for (const outcome of ['refused', 'before', 'after', 'created']) {
      expect(lines).toContain(`simulacat_comment_writes_total{outcome="${outcome}"} 1`);
    }
    expect(lines).toContain('simulacat_observer_failures_total 4');
    expect(metrics).not.toContain('sentinel');
  } finally {
    await server.ensureClose();
  }
});
