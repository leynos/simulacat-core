/**
 * @file Check observer isolation, bounded retention and parser error routing.
 *
 * Exercise createRequestLog and protected Express middleware with generated
 * histories and parser failures. Verify that eviction leaves earlier snapshots
 * intact.
 */
import {z} from 'zod';
import {once} from 'node:events';
import {expect, it} from 'bun:test';
import express, {type ErrorRequestHandler} from 'express';
import fc from 'fast-check';
import {createRequestLog, simulation} from '../src/index.ts';
import {protectRequests} from '../src/middleware/protected-requests.ts';

it.each([0, -1, 1.5, 10_001, Number.NaN, Infinity])('rejects invalid log capacity %s', (capacity) => {
  expect(() => createRequestLog(capacity)).toThrow();
});

/** Verify that eviction preserves earlier snapshots. */
function checkRetention(capacity: number | undefined, overflow: number) {
  const log = createRequestLog(capacity);
  const limit = capacity ?? 1024;
  const events = Array.from({length: limit + overflow}, (_, i) => ({
    sequence: i + 1,
    method: 'GET',
    route: '/health',
    status: 200
  }));
  const initial = events.slice(0, limit);
  for (const event of initial) log.onRequest(event);
  const full = log.snapshot();
  for (const event of events.slice(limit)) log.onRequest(event);
  expect(full).toEqual({requests: initial, lost: false});
  expect(log.snapshot()).toEqual({requests: events.slice(-limit), lost: overflow > 0});
}

it('retains independent ordered snapshots before and after eviction', () => {
  checkRetention(undefined, 1);
  fc.assert(fc.property(fc.integer({min: 1, max: 10_000}), fc.integer({min: 0, max: 50}), checkRetention), {
    examples: [
      [1, 50],
      [10_000, 1],
      [1024, 0]
    ]
  });
});

it('continues sequencing after a synchronous observer failure', async () => {
  const seen: number[] = [];
  const server = await simulation({
    onRequest(event) {
      seen.push(event.sequence);
      if (event.sequence === 1) throw new Error('untrusted observer');
    }
  }).listen(0);
  try {
    for (let index = 0; index < 2; index++) {
      const response = await fetch(`http://localhost:${server.port}/health`);
      expect(response.status).toBe(200);
    }
    expect(seen).toEqual([1, 2]);
  } finally {
    await server.ensureClose();
  }
});

it('forwards non-parser errors and hides details for other parser statuses', async () => {
  const app = express();
  const unknown = new Error('not a parser failure');
  app.use((request, _response, next) =>
    next(request.path === '/unknown' ? unknown : {status: 409, message: 'private'})
  );
  protectRequests(app, {mount: '', now: undefined, onRequest: undefined});
  const fallback: ErrorRequestHandler = (error, _request, response, _next) => {
    response.sendStatus(error === unknown ? 418 : 500);
  };
  app.use(fallback);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = z.object({port: z.number().int().positive()}).parse(server.address());
    const origin = `http://127.0.0.1:${address.port}`;
    const forwarded = await fetch(origin + '/unknown');
    expect(forwarded.status).toBe(418);
    const response = await fetch(origin + '/parser');
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({message: 'Request failed'});
  } finally {
    server.close();
  }
});
