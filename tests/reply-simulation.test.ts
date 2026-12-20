/** @file HTTP contract tests for isolated comment fixtures. */
import {expect, it} from 'bun:test';
import {createRequestLog, simulation, type CommentsOptions, type RequestObservation} from '../src/index.ts';
const initialState = {
  users: [
    {id: 7, login: 'mona', organizations: []},
    {id: 8, login: 'writer', organizations: []}
  ],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'widgets'}],
  branches: [{owner: 'acme', repo: 'widgets', name: 'main'}],
  blobs: [],
  issues: [{owner: 'acme', repo: 'widgets', number: 123, title: 'Test'}],
  pullRequests: [
    {
      owner: 'acme',
      repo: 'widgets',
      number: 123,
      title: 'Test',
      head: {ref: 'topic', sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'},
      base: {ref: 'main', sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'}
    }
  ]
};
const now = '2026-01-02T00:00:00Z';
const seed = {
  owner: 'acme',
  repo: 'widgets',
  number: 123,
  id: 5001,
  author: {id: 7, login: 'mona', type: 'User'},
  body: 'Review',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
};
const headers = {authorization: 'Bearer synthetic-only', 'content-type': 'application/json'};
const base = '/repos/acme/widgets';
/** Inspect the decoded body after awaiting transport. */
async function payload(pending: Promise<Response>) {
  const response = await pending;
  return response.json();
}

/** Start a new listener with isolated seed data and observations. */
const start = async (comments: CommentsOptions, events: RequestObservation[] = []) => {
  const server = await simulation({initialState, comments, onRequest: (event) => events.push(event)}).listen(0);
  return {server, url: `http://localhost:${server.port}`};
};
it('reads and writes a review reply under its root', async () => {
  const {server, url} = await start({
    reviewComments: [seed],
    bearerUsers: [{token: 'synthetic-only', login: 'writer'}]
  });
  try {
    const response = await fetch(`${url}${base}/pulls/123/comments/5001/replies`, {
      method: 'POST',
      headers: {...headers, 'x-test': 'header-sentinel'},
      body: JSON.stringify({body: 'A reply'})
    });
    expect(response.status).toBe(201);
    const reply = await response.json();
    expect(reply.in_reply_to_id).toBe(5001);
    expect(reply.user.login).toBe('writer');
    const read = await fetch(`${url}${base}/pulls/comments/${reply.id}`);
    expect(await read.json()).toMatchObject({body: 'A reply'});
  } finally {
    await server.ensureClose();
  }
});
it('posts to a nested review comment and stores the root relationship', async () => {
  const child = {...seed, id: 5002, body: 'Existing reply', inReplyToId: 5001};
  const {server, url} = await start({
    reviewComments: [seed, child],
    bearerUsers: [{token: 'synthetic-only', login: 'writer'}]
  });
  try {
    const post = (id: number) =>
      fetch(`${url}${base}/pulls/123/comments/${id}/replies`, {
        method: 'POST',
        headers,
        body: JSON.stringify({body: 'Nested response'})
      });
    const response = await post(child.id);
    expect(response.status).toBe(201);
    const posted = await response.json();
    expect(posted.in_reply_to_id).toBe(5001);
    expect(await payload(post(posted.id))).toMatchObject({in_reply_to_id: 5001});
    const read = await payload(fetch(`${url}${base}/pulls/comments/${posted.id}`));
    expect(read).toMatchObject({id: posted.id, body: 'Nested response', in_reply_to_id: 5001});
  } finally {
    await server.ensureClose();
  }
});
it('stores after a failed acknowledgement and records redacted status', async () => {
  const events: RequestObservation[] = [];
  const path = `${base}/issues/123/comments`;
  const {server, url} = await start(
    {
      bearerUsers: [{token: 'synthetic-only', login: 'writer'}],
      faults: [{method: 'POST', path, times: 1, status: 503, phase: 'after'}],
      now
    },
    events
  );
  try {
    const response = await fetch(`${url + path}?note=query-sentinel`, {
      method: 'POST',
      headers: {...headers, 'x-test': 'header-sentinel'},
      body: JSON.stringify({body: 'unique sentinel'})
    });
    expect(response.status).toBe(503);
    expect(response.headers.get('date')).toBe('Fri, 02 Jan 2026 00:00:00 GMT');
    const rows = await payload(fetch(url + path));
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toBe('unique sentinel');
    expect(events[0]).toEqual({
      sequence: 1,
      method: 'POST',
      route: '/repos/:owner/:repo/issues/:number/comments',
      status: 503
    });
    expect(JSON.stringify(events)).not.toContain('sentinel');
  } finally {
    await server.ensureClose();
  }
});
it('returns a next page link only when rows remain', async () => {
  const rows = Array.from({length: 101}, (_, index) => ({...seed, id: 5001 + index}));
  const {server, url} = await start({reviewComments: rows});
  try {
    const first = await fetch(`${url}${base}/pulls/123/comments?per_page=100`);
    expect(await first.json()).toHaveLength(100);
    expect(first.headers.get('link')).toContain('rel="next"');
    const second = await fetch(`${url}${base}/pulls/123/comments?per_page=100&page=2`);
    expect(await second.json()).toHaveLength(1);
    expect(second.headers.get('link')).toBeNull();
  } finally {
    await server.ensureClose();
  }
});
it('refuses one concurrent write before storage', async () => {
  const path = `${base}/issues/123/comments`;
  const {server, url} = await start({
    bearerUsers: [{token: 'synthetic-only', login: 'writer'}],
    faults: [{method: 'POST', path, times: 1, status: 503, phase: 'before'}]
  });
  try {
    const post = () => fetch(url + path, {method: 'POST', headers, body: JSON.stringify({body: 'write'})});
    const results = await Promise.all([post(), post()]);
    expect(results.map((item) => item.status).toSorted()).toEqual([201, 503]);
    expect(await payload(fetch(url + path))).toHaveLength(1);
  } finally {
    await server.ensureClose();
  }
});
it('filters strict since and rejects unknown identities', async () => {
  const path = `${base}/issues/123/comments`;
  const {server, url} = await start({
    issueComments: [seed],
    bearerUsers: [{token: 'synthetic-only', login: 'writer'}]
  });
  try {
    const since = await fetch(`${url}${path}?since=2026-01-01T00:00:00Z`);
    expect(await since.json()).toEqual([]);
    const anonymous = await fetch(url + path, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({body: 'blocked'})
    });
    expect(anonymous.status).toBe(401);
    expect(
      await fetch(`${url}${base}/pulls/123/comments/999999/replies`, {
        method: 'POST',
        headers,
        body: JSON.stringify({body: 'blocked'})
      })
    ).toMatchObject({status: 404});
    expect(await fetch(`${url}${base}/issues/123/comments?per_page=101`)).toMatchObject({status: 400});
  } finally {
    await server.ensureClose();
  }
});

const path = `${base}/issues/123/comments`;
const bearerUsers = [{token: 'synthetic-only', login: 'writer'}];
/** Write through the mapped actor unless explicit headers override it. */
const write = (url: string, extra: Record<string, string> = {}) =>
  fetch(url + path, {method: 'POST', headers: {...headers, ...extra}, body: JSON.stringify({body: 'new comment'})});

for (const count of [0, 1, 99, 100, 101]) {
  it(`paginates ${count} eligible comments after filtering and tie-breaking`, async () => {
    const eligible = Array.from({length: count}, (_, index) => ({...seed, id: 100 + index, updatedAt: now}));
    const issueComments = [...eligible.toReversed(), seed, {...seed, id: 5002, updatedAt: '2026-01-01T01:00:00Z'}];
    const {server, url} = await start({issueComments});
    try {
      const query = `${url + path}?since=2026-01-01T01:00:00Z&per_page=100`;
      for (const page of [1, 2, 3]) {
        const response = await fetch(`${query}&page=${page}`);
        const rows: {id: number}[] = await response.json();
        expect(rows.map((row) => row.id)).toEqual(eligible.slice((page - 1) * 100, page * 100).map((row) => row.id));
        const link = response.headers.get('link');
        if (count > page * 100) {
          expect(link).toContain('rel="next"');
          expect(link).toContain('page=2');
          expect(link).toContain('since=');
        } else expect(link).toBeNull();
      }
    } finally {
      await server.ensureClose();
    }
  });
}

it('keeps a seeded review thread local to its owner and pull request', async () => {
  const child = {...seed, id: 5002, inReplyToId: seed.id};
  const {server, url} = await start({reviewComments: [seed, child], canonicalOwnership: true, bearerUsers});
  try {
    const read = await fetch(`${url + base}/pulls/comments/5002`);
    expect(await read.json()).toMatchObject({
      in_reply_to_id: 5001,
      html_url: 'https://github.com/acme/widgets/pull/123#discussion_r5002'
    });
    expect(await fetch(`${url}/repos/other/widgets/pulls/comments/5002`)).toMatchObject({status: 404});
    expect(await fetch(`${url + base}/pulls/124/comments`)).toMatchObject({status: 404});
  } finally {
    await server.ensureClose();
  }
});

it('respects explicit actors and rejects an unmapped bearer without a write', async () => {
  const {server, url} = await start({bearerUsers});
  try {
    expect(await write(url, {authorization: 'Bearer unmapped'})).toMatchObject({status: 401});
    const first = await payload(write(url, {'x-simulacat-actor': 'user:mona'}));
    const second = await payload(write(url));
    expect(first.user.login).toBe('mona');
    expect(second.user.login).toBe('writer');
    expect(first.id).not.toBe(second.id);
    expect(await payload(fetch(url + path))).toEqual([first, second]);
  } finally {
    await server.ensureClose();
  }
});

it('keeps rows and fault consumption private to one simulation', async () => {
  const options: CommentsOptions = {
    bearerUsers,
    faults: [{method: 'POST', path, phase: 'before', status: 503, times: 1}]
  };
  const first = await start(options);
  try {
    const second = await start(options);
    try {
      expect(await fetch(first.url + path)).toMatchObject({status: 200});
      expect(await write(first.url)).toMatchObject({status: 503});
      const accepted = await write(first.url);
      expect(accepted.status).toBe(201);
      expect(await write(second.url)).toMatchObject({status: 503});
      expect(await payload(fetch(second.url + path))).toEqual([]);
    } finally {
      await second.server.ensureClose();
    }
  } finally {
    await first.server.ensureClose();
  }
});

const invalidCases: [string, CommentsOptions][] = [
  ['duplicate review IDs', {reviewComments: [seed, seed]}],
  ['duplicate IDs', {issueComments: [seed, seed]}],
  ['missing parent', {reviewComments: [{...seed, inReplyToId: 999}]}],
  ['invalid issue parent', {issueComments: [{...seed, inReplyToId: 10}]}],
  ['unknown number', {issueComments: [{...seed, number: 124}]}],
  ['inconsistent author', {issueComments: [{...seed, author: {...seed.author, id: 8}}]}],
  ['duplicate token', {bearerUsers: [...bearerUsers, ...bearerUsers]}],
  ['unsafe ID', {reviewComments: [{...seed, id: Number.MAX_SAFE_INTEGER}]}]
];
for (const [reason, comments] of invalidCases) {
  it(`rejects fixtures with ${reason}`, async () => {
    await expect(start(comments)).rejects.toThrow();
  });
}

it('observes requests without enabling comment fixtures or exposing arbitrary paths', async () => {
  const events: RequestObservation[] = [];
  const server = await simulation({
    initialState,
    onRequest: (event) => {
      events.push(event);
      throw new Error('An observer cannot change a response');
    }
  }).listen(0);
  try {
    const url = `http://localhost:${server.port}`;
    const health = await fetch(`${url}/health?note=sentinel`);
    expect(health.status).toBe(200);
    const unknown = await fetch(`${url}/sentinel`);
    expect(events).toEqual([
      {sequence: 1, method: 'GET', route: '/health', status: 200},
      {sequence: 2, method: 'GET', route: '/unmapped', status: unknown.status}
    ]);
  } finally {
    await server.ensureClose();
  }
});

it('keeps the newest completed requests and reports overflow without changing prior snapshots', async () => {
  const log = createRequestLog(1);
  const server = await simulation({initialState, onRequest: log.onRequest}).listen(0);
  try {
    const url = `http://localhost:${server.port}/health`;
    await fetch(url);
    const first = log.snapshot();
    await fetch(url);
    expect(first).toEqual({lost: false, requests: [{sequence: 1, method: 'GET', route: '/health', status: 200}]});
    expect(log.snapshot()).toEqual({
      lost: true,
      requests: [{sequence: 2, method: 'GET', route: '/health', status: 200}]
    });
    expect(() => createRequestLog(0)).toThrow();
  } finally {
    await server.ensureClose();
  }
});

it('keeps returned links on the configured API mount and supports direct read-back', async () => {
  const server = await simulation({
    initialState,
    apiUrl: '/api/v3',
    comments: {issueComments: [seed], reviewComments: [seed]}
  }).listen(0);
  try {
    const origin = `http://localhost:${server.port}`;
    const root = `${origin}/api/v3${base}`;
    for (const family of ['issues', 'pulls']) {
      const response = await fetch(`${root}/${family}/123/comments`);
      expect(response.status).toBe(200);
      const [comment] = await response.json();
      expect(comment.url).toBe(`${root}/${family}/comments/5001`);
      expect(comment.issue_url ?? comment.pull_request_url).toBe(`${root}/${family}/123`);
      expect(await payload(fetch(comment.url))).toEqual(comment);
    }
  } finally {
    await server.ensureClose();
  }
});

it('matches faults against the complete mounted path without the query', async () => {
  const mounted = `/api/v3${path}`;
  const server = await simulation({
    initialState,
    apiUrl: '/api/v3',
    comments: {bearerUsers, faults: [{method: 'POST', path: mounted, times: 1, status: 503, phase: 'before'}]}
  }).listen(0);
  try {
    const url = `http://localhost:${server.port}${mounted}`;
    const response = await fetch(`${url}?probe=1`, {method: 'POST', headers, body: JSON.stringify({body: 'blocked'})});
    expect(response.status).toBe(503);
    expect(await payload(fetch(url))).toEqual([]);
  } finally {
    await server.ensureClose();
  }
});

it('uses the configured fallback when the request host is invalid', async () => {
  const server = await simulation({initialState, comments: {issueComments: [seed]}}).listen(0);
  const previous = process.env['SIMULACAT_GITHUB_API_URL'];
  try {
    process.env['SIMULACAT_GITHUB_API_URL'] = 'http://localhost:12345';
    const response = await fetch(`http://localhost:${server.port}${path}`, {headers: {host: 'invalid host'}});
    expect(response.status).toBe(200);
    const [comment] = await response.json();
    expect(comment.url).toBe(`http://localhost:12345${base}/issues/comments/5001`);
  } finally {
    if (previous === undefined) delete process.env['SIMULACAT_GITHUB_API_URL'];
    else process.env['SIMULACAT_GITHUB_API_URL'] = previous;
    await server.ensureClose();
  }
});

it('labels identity requests at the configured mount without exposing unknown suffixes', async () => {
  const log = createRequestLog();
  const server = await simulation({
    initialState,
    apiUrl: '/api/v3',
    comments: {bearerUsers},
    onRequest: log.onRequest
  }).listen(0);
  try {
    const origin = `http://localhost:${server.port}`;
    const response = await fetch(`${origin}/api/v3/user`, {headers});
    expect(response.status).toBe(200);
    await fetch(`${origin}/api/v3/private/user`, {headers});
    expect(log.snapshot().requests.map((event) => event.route)).toEqual(['/user', '/unmapped']);
  } finally {
    await server.ensureClose();
  }
});
