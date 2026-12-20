/** @file Check observer isolation, bounded retention and parser error routing. */
import {z} from 'zod';
import {once} from 'node:events';
import {expect, it} from 'bun:test';
import express, {type ErrorRequestHandler} from 'express';
import fc from 'fast-check';
import {createRequestLog, simulation} from '../src/index.ts';
import {protectRequests} from '../src/middleware/protected-requests.ts';

it('rejects an oversized request log', () => {
  expect(() => createRequestLog(10_001)).toThrow();
});

it('retains the ordered tail and reports exactly when eviction occurs', () => {
  fc.assert(
    fc.property(fc.integer({min: 1, max: 20}), fc.integer({min: 0, max: 50}), (capacity, count) => {
      const log = createRequestLog(capacity);
      const events = Array.from({length: count}, (_, i) => ({
        sequence: i + 1,
        method: 'GET',
        route: '/health',
        status: 200
      }));
      for (const event of events) log.onRequest(event);
      expect(log.snapshot()).toEqual({requests: events.slice(-capacity), lost: count > capacity});
    })
  );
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
