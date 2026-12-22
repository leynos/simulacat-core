/**
 * @file Verify read-only comment routes and listener-local write counters.
 *
 * Use the shared reply fixtures to compare HTTP responses with store activity
 * and metrics. These checks catch accidental writes during reads and counters
 * shared across listeners.
 */
import {expect, it, spyOn} from 'bun:test';
import {commentRoutes} from '../src/http/comment-routes.ts';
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

for (const [family, target] of [
  ['issue', path],
  ['review', `${base}/pulls/123/comments/5001/replies`]
] as const) {
  it(`counts ${family} writes and observer failures without reflecting private data`, async () => {
    const faults = (['before', 'after'] as const).map((phase) => ({
      method: 'POST' as const,
      path: target,
      times: 1,
      phase,
      status: 503
    }));
    const server = await simulation({
      initialState,
      comments: {bearerUsers, faults, reviewComments: [seed]},
      onRequest() {
        throw new Error('observer-sentinel');
      }
    }).listen(0);
    const url = `http://localhost:${server.port}`;
    try {
      const refused = await fetch(url + target, {...post, headers: {...headers, authorization: 'Bearer missing'}});
      expect(refused.status).toBe(401);
      const invalid = await fetch(url + target, {...post, body: '{}'});
      expect(invalid.status).toBe(422);
      const missing = await fetch(url + target.replace('/123/', '/999/'), post);
      expect(missing.status).toBe(404);
      for (const expected of [503, 503, 201]) {
        const response = await fetch(url + target, post);
        expect(response.status).toBe(expected);
      }
      const response = await fetch(url + '/metrics');
      const metrics = await response.text();
      const lines = metrics.split('\n');
      const surface = family === 'issue' ? commentRoutes.issueList : commentRoutes.reviewWrite;
      expect(lines).toContain(
        `simulacat_actor_observations_total{event="rest-authentication",actor_kind="anonymous",outcome="failure",source="",reason="${surface}"} 1`
      );
      expect(lines).toContain('# TYPE simulacat_comment_writes_total counter');
      expect(lines).toContain('# TYPE simulacat_observer_failures_total counter');
      for (const outcome of ['unauthenticated', 'not-found', 'validation', 'before', 'after', 'created']) {
        expect(lines).toContain(`simulacat_comment_writes_total{family="${family}",outcome="${outcome}"} 1`);
      }
      expect(lines).toContain('simulacat_observer_failures_total 6');
      expect(metrics).not.toContain('sentinel');
    } finally {
      await server.ensureClose();
    }
  });
}

it('matches faults without spending a rule until the write port selects it', async () => {
  const {matchFault, createFaultTaker} = await import('../src/rest/comment-faults.ts');
  const rule = {method: 'POST', path, phase: 'after', status: 503, times: 1} as const;
  expect(matchFault([rule], 'GET', path)).toBeUndefined();
  expect(matchFault([rule], 'POST', path)).toBe(rule);
  const take = createFaultTaker([rule]);
  expect(take('POST', path)?.phase).toBe('after');
  expect(take('POST', path)).toBeUndefined();
  expect(rule.times).toBe(1);
});

it('distinguishes an unpersisted update from a duplicate on the wire', async () => {
  const {server, url} = await start({bearerUsers});
  const table = server.simulationStore.schema.issueComments;
  const add = spyOn(table, 'add').mockImplementation(() => () => {});
  try {
    const response = await fetch(url + path, post);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({message: 'Comment write failed'});
    const scrape = await fetch(url + '/metrics');
    const body = await scrape.text();
    const lines = body.split('\n');
    expect(lines).toContain('simulacat_comment_writes_total{family="issue",outcome="write-failure"} 1');
    expect(lines).toContain('simulacat_comment_writes_total{family="issue",outcome="conflict"} 0');
  } finally {
    add.mockRestore();
    await server.ensureClose();
  }
});

it('counts one failed write when validation throws before dispatch', async () => {
  const {server, url} = await start({bearerUsers});
  const table = server.simulationStore.schema.pullRequests;
  // Allow the route target lookup, then fail the domain validation read.
  const original = table.selectTableAsList.bind(table);
  const select = spyOn(table, 'selectTableAsList')
    .mockImplementationOnce(original)
    .mockImplementationOnce(() => {
      throw new Error('unexpected validation failure');
    });
  try {
    const response = await fetch(url + path, post);
    expect(response.status).toBe(500);
    await response.text();
    const scrape = await fetch(url + '/metrics');
    const body = await scrape.text();
    expect(body.split('\n')).toContain('simulacat_comment_writes_total{family="issue",outcome="write-failure"} 1');
  } finally {
    select.mockRestore();
    await server.ensureClose();
  }
});
