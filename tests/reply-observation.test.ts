/**
 * @file Verify privacy at the foundation server boundary.
 *
 * Send valid and malformed requests through the public simulator. Compare the
 * request log with foundation diagnostics to catch disclosure and missed parser
 * failures.
 */
import {expect, it, spyOn} from 'bun:test';
import {createRequestLog, simulation} from '../src/index.ts';

for (const options of [{comments: {}}, {onRequest: createRequestLog().onRequest}, {}]) {
  const protectedMode = Object.keys(options).length > 0;
  it(`controls foundation logs with ${Object.keys(options).join(', ') || 'defaults'}`, async () => {
    const server = await simulation(options).listen(0);
    const origin = `http://localhost:${server.port}`;
    const debug = spyOn(console, 'debug').mockImplementation(() => {});
    const previous = process.env['SIMULACAT_ACTOR_OBSERVABILITY'];
    process.env['SIMULACAT_ACTOR_OBSERVABILITY'] = '1';
    try {
      await fetch(origin + '/path-sentinel?q=query-sentinel', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-request-id': 'id-sentinel',
          'x-simulacat-user': 'actor-sentinel',
          'x-correlation-id': 'correlation-sentinel'
        },
        body: JSON.stringify({body: 'body-sentinel'})
      });
      const page = await fetch(origin + '/simulation');
      const html = await page.text();
      const {schema, store} = server.simulationStore;
      const logs = schema.simulationLogs.selectTableAsList(store.getState());
      if (protectedMode) {
        expect(logs).toHaveLength(0);
        expect(html).not.toContain('sentinel');
        expect(JSON.stringify(debug.mock.calls)).not.toContain('sentinel');
      } else {
        expect(JSON.stringify(logs)).toContain('body-sentinel');
      }
    } finally {
      debug.mockRestore();
      if (previous === undefined) delete process.env['SIMULACAT_ACTOR_OBSERVABILITY'];
      else process.env['SIMULACAT_ACTOR_OBSERVABILITY'] = previous;
      await server.ensureClose();
    }
  });
}
it('observes malformed JSON once with a fixed date and safe route', async () => {
  const log = createRequestLog();
  const server = await simulation({
    apiUrl: '/api/v3',
    comments: {now: '2026-01-02T00:00:00Z'},
    onRequest: log.onRequest
  }).listen(0);
  const origin = `http://localhost:${server.port}`;
  try {
    const response = await fetch(origin + '/api/v3/repos/acme/widget/issues/123/comments', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: '{"body":"sentinel'
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({message: 'Problems parsing JSON'});
    expect(response.headers.get('date')).toBe('Fri, 02 Jan 2026 00:00:00 GMT');
    await fetch(origin + '/health');
    expect(log.snapshot().requests).toEqual([
      {sequence: 1, method: 'POST', route: '/repos/:owner/:repo/issues/:number/comments', status: 400},
      {sequence: 2, method: 'GET', route: '/health', status: 200}
    ]);
  } finally {
    await server.ensureClose();
  }
});

it('reports an oversized review reply without logging its payload', async () => {
  const log = createRequestLog();
  const server = await simulation({onRequest: log.onRequest}).listen(0);
  try {
    const response = await fetch(`http://localhost:${server.port}/repos/a/b/pulls/1/comments/2/replies`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({body: 'x'.repeat(110_000)})
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({message: 'Payload Too Large'});
    expect(log.snapshot().requests).toEqual([
      {sequence: 1, method: 'POST', route: '/repos/:owner/:repo/pulls/:number/comments/:root/replies', status: 413}
    ]);
  } finally {
    await server.ensureClose();
  }
});

for (const headers of [
  {'content-type': 'application/json; charset=sentinel'},
  {'content-type': 'application/json', 'content-encoding': 'sentinel'}
]) {
  it(`handles unsupported ${Object.keys(headers).join(', ')} before router dispatch`, async () => {
    const log = createRequestLog();
    const server = await simulation({onRequest: log.onRequest}).listen(0);
    try {
      const response = await fetch(`http://localhost:${server.port}/repos/a/b/issues/1/comments`, {
        method: 'POST',
        headers,
        body: '{}'
      });
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({message: 'Unsupported Media Type'});
      expect(log.snapshot().requests).toEqual([
        {sequence: 1, method: 'POST', route: '/repos/:owner/:repo/issues/:number/comments', status: 415}
      ]);
    } finally {
      await server.ensureClose();
    }
  });
}

it('confirms the foundation action logger is active outside protected mode', async () => {
  const server = await simulation({extend: {extendStore: {logs: true}}}).listen(0);
  const actions = spyOn(console, 'dir').mockImplementation(() => {});
  try {
    await fetch(`http://localhost:${server.port}/health?q=control-sentinel`);
    expect(JSON.stringify(actions.mock.calls)).toContain('control-sentinel');
  } finally {
    actions.mockRestore();
    await server.ensureClose();
  }
});

it('rejects malformed path escapes before route matching without reflecting URL data', async () => {
  const log = createRequestLog();
  const server = await simulation({comments: {}, onRequest: log.onRequest}).listen(0);
  try {
    const response = await fetch(
      `http://localhost:${server.port}/repos/private-sentinel%ZZ/widget/issues/123/comments`
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({message: 'Bad Request'});
    expect(log.snapshot().requests).toEqual([{method: 'GET', sequence: 1, route: '/unmapped', status: 400}]);
  } finally {
    await server.ensureClose();
  }
});

it('counts GraphQL requests without disclosing queries or matching unrelated paths', async () => {
  const log = createRequestLog();
  const server = await simulation({onRequest: log.onRequest}).listen(0);
  try {
    const origin = `http://localhost:${server.port}`;
    const response = await fetch(`${origin}/graphql?trace=private`, {
      method: 'POST',
      headers: {'content-type': 'application/json', accept: 'application/vnd.github+json'},
      body: JSON.stringify({query: 'query PrivateProbe { __typename }'})
    });
    expect(await response.json()).toEqual({data: {__typename: 'Query'}});
    const other = await fetch(`${origin}/private/graphql`);
    expect(log.snapshot()).toEqual({
      lost: false,
      requests: [
        {sequence: 1, method: 'POST', route: '/graphql', status: 200},
        {sequence: 2, method: 'GET', route: '/unmapped', status: other.status}
      ]
    });
  } finally {
    await server.ensureClose();
  }
});
