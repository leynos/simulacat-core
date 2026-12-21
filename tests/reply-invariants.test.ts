/**
 * @file Exercise validation, fixed clocks and generated HTTP histories.
 *
 * Use fast-check and the shared reply fixtures to compare observable REST
 * behaviour across generated histories and catch ordering or timestamp
 * regressions.
 */
import {expect, it} from 'bun:test';
import fc from 'fast-check';
import {simulation} from '../src/index.ts';
import {initialState, now, seed, headers, base, payload, start, bearerUsers} from './reply-fixtures.ts';

const path = `${base}/issues/123/comments`;
const review = `${base}/pulls/123/comments/5001/replies`;

/** Send a JSON write without relying on another client's request history. */
function post(url: string, body: {body?: string}) {
  return fetch(url, {method: 'POST', headers, body: JSON.stringify(body)});
}

it('rejects invalid writes, unknown rows and invalid cursors', async () => {
  const {server, url} = await start({bearerUsers, reviewComments: [seed]});
  try {
    for (const route of [path, review]) {
      for (const input of [{}, {body: ''}]) {
        const response = await post(url + route, input);
        expect(response.status).toBe(422);
        expect(await response.json()).toEqual({message: 'Validation Failed'});
      }
    }
    for (const family of ['issues', 'pulls']) {
      expect(await fetch(`${url}${base}/${family}/comments/999999`)).toMatchObject({status: 404});
    }
    expect(await fetch(`${url}${path}?since=not-a-date`)).toMatchObject({status: 400});
  } finally {
    await server.ensureClose();
  }
});

it('reads leave IDs and faults untouched and the write uses the fixture clock', async () => {
  const {server, url} = await start({
    bearerUsers,
    now,
    issueComments: [seed],
    faults: [{method: 'POST', path, status: 503, times: 1, phase: 'before'}]
  });
  try {
    expect(await payload(fetch(url + path))).toHaveLength(1);
    expect(await payload(fetch(`${url}${base}/issues/comments/5001`))).toMatchObject({id: 5001});
    expect(await post(url + path, {body: 'refused'})).toMatchObject({status: 503});
    expect(await payload(fetch(url + path))).toHaveLength(1);
    const row = await payload(post(url + path, {body: 'stored'}));
    const timestamp = new Date(now).toISOString();
    expect(row).toMatchObject({id: 5002, created_at: timestamp, updated_at: timestamp});
    expect(row.html_url).toEndWith('/pull/123#issuecomment-5002');
  } finally {
    await server.ensureClose();
  }
});

it('links plain issue comments to the issue', async () => {
  const server = await simulation({
    initialState: {...initialState, pullRequests: []},
    comments: {issueComments: [seed]}
  }).listen(0);
  try {
    const row = await payload(fetch(`http://localhost:${server.port}${base}/issues/comments/5001`));
    expect(row.html_url).toEndWith('/issues/123#issuecomment-5001');
  } finally {
    await server.ensureClose();
  }
});

/** Generate ties on a small clock while keeping identifiers unique. */
function stamp(offset: number) {
  return new Date(Date.parse(seed.createdAt) + offset * 1000).toISOString();
}

const pageCase = fc.record({
  seconds: fc.array(fc.integer({min: 0, max: 5}), {minLength: 100, maxLength: 130}),
  boundary: fc.integer({min: 0, max: 4}),
  size: fc.integer({min: 1, max: 100}),
  page: fc.integer({min: 1, max: 4})
});

it('orders eligible rows before paging and advertises only reachable next pages', async () => {
  await fc.assert(
    fc.asyncProperty(pageCase, async ({seconds, boundary, size, page}) => {
      const since = stamp(boundary);
      const rows = [boundary, ...seconds]
        .map((second, i) => ({...seed, id: i + 1, updatedAt: stamp(second)}))
        .toReversed();
      const {server, url} = await start({issueComments: rows});
      try {
        const response = await fetch(`${url}${path}?since=${since}&per_page=${size}&page=${page}`);
        expect(response.status).toBe(200);
        const eligible = rows
          .filter((row) => row.updatedAt > since)
          .toSorted((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id - b.id);
        const actual: {id: number}[] = await response.json();
        expect(actual.map((row) => row.id)).toEqual(
          eligible.slice((page - 1) * size, page * size).map((row) => row.id)
        );
        expect(response.headers.get('link')?.includes('rel="next"') ?? false).toBe(eligible.length > page * size);
      } finally {
        await server.ensureClose();
      }
    }),
    {seed: 41, numRuns: 15}
  );
}, 60_000);

const faultPhase = fc.constantFrom('before' as const, 'after' as const);
it('models exactly one stored write for each after fault and none for before faults', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(faultPhase, {minLength: 1, maxLength: 8}), async (phases) => {
      const faults = phases.map((phase) => ({phase, times: 1, status: 503, method: 'POST' as const, path}));
      const {server, url} = await start({bearerUsers, faults, now});
      try {
        const expected: string[] = [];
        for (const [index, phase] of phases.entries()) {
          const body = `reply ${index}`;
          expect(await post(url + path, {body})).toMatchObject({status: 503});
          if (phase === 'after') expected.push(body);
          const rows: {id: number; body: string}[] = await payload(fetch(url + path));
          expect(rows.map((row) => row.body)).toEqual(expected);
          expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
        }
      } finally {
        await server.ensureClose();
      }
    }),
    {seed: 101, numRuns: 10}
  );
}, 30_000);

it('rejects sub-millisecond fixtures and filters instead of rounding them', async () => {
  const precise = '2026-01-01T00:00:00.0001Z';
  expect(() => simulation({initialState, comments: {issueComments: [{...seed, updatedAt: precise}]}})).toThrow(
    'millisecond precision'
  );
  expect(() => simulation({comments: {now: precise}})).toThrow('millisecond precision');
  const {server, url} = await start({issueComments: [seed]});
  try {
    expect(await fetch(`${url}${path}?since=${precise}`)).toMatchObject({status: 400});
  } finally {
    await server.ensureClose();
  }
});

for (const header of ['x-github-user', 'x-simulacat-user']) {
  it(`prefers ${header} to a mapped Bearer token`, async () => {
    const {server, url} = await start({bearerUsers});
    try {
      const response = fetch(url + path, {
        method: 'POST',
        headers: {...headers, [header]: 'mona'},
        body: JSON.stringify({body: 'legacy selection'})
      });
      const written = await payload(response);
      expect(written.user.login).toBe('mona');
    } finally {
      await server.ensureClose();
    }
  });
}
