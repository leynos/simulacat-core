/**
 * @file Exercise read-only comment operations independently of client retries.
 *
 * Read through the store and an Express router with instrumented write ports.
 * Follow each read phase with a write so skipped reservations, fault selection
 * and the injected observers have positive controls.
 */
import {once} from 'node:events';
import {expect, it, mock, spyOn} from 'bun:test';
import express from 'express';
import {z} from 'zod';
import {requestActorMiddleware} from '../src/middleware/request-actor.ts';
import {commentsSchema, registerCommentRoutes} from '../src/rest/comments.ts';
import {readCommentModel} from '../src/store/comment-model.ts';
import {commentOperations} from '../src/store/comment-operations.ts';
import {base, now, seed, start} from './reply-fixtures.ts';

const fixtures = {issueComments: [seed], reviewComments: [seed]};
const issue = `${base}/issues/123/comments`;
const review = `${base}/pulls/123/comments`;

it('keeps snapshots and both ID sequences intact through direct reads', async () => {
  const {server} = await start(fixtures);
  const store = server.simulationStore;
  const create = spyOn(store.actions, 'createComment');
  try {
    const before = store.store.getState();
    const operations = commentOperations(store);
    const model = readCommentModel(store);
    expect(model.issueComments).toEqual([seed]);
    expect(model.reviewComments).toEqual([seed]);
    for (const kind of ['issue', 'review'] as const) {
      const queries = operations.queries(kind);
      expect(queries.hasTarget(seed)).toBe(true);
      expect(queries.page({target: seed, offset: 0, limit: 1}).rows).toEqual([seed]);
      expect(queries.single(seed.owner, seed.repo, seed.id)).toEqual(seed);
    }
    expect(store.store.getState()).toBe(before);
    expect(create).not.toHaveBeenCalled();
    for (const kind of ['issue', 'review'] as const) {
      const result = await operations.append(kind, seed);
      expect(result).toMatchObject({ok: true, comment: {id: seed.id + 1}});
    }
    expect(create).toHaveBeenCalledTimes(2);
  } finally {
    create.mockRestore();
    await server.ensureClose();
  }
});

it('leaves the write clock, outcome recorder and fault budget untouched on GET', async () => {
  const {server} = await start(fixtures);
  const app = express();
  const observeAuthenticationFailure = mock((...args: unknown[]) => args);
  const writeClock = mock(() => now);
  const recordOutcome = mock((kind: string, outcome: string, status: number) => ({kind, outcome, status}));
  const options = commentsSchema.parse({
    faults: [{method: 'POST', path: issue, phase: 'before', times: 1, status: 503}]
  });
  app.use(express.json(), requestActorMiddleware());
  registerCommentRoutes(app, server.simulationStore, options, {
    mount: '',
    apiUrl: undefined,
    observeAuthenticationFailure,
    writeClock,
    recordOutcome
  });
  const listener = app.listen(0, '127.0.0.1');
  try {
    await once(listener, 'listening');
    const address = z.object({port: z.number().int().positive()}).parse(listener.address());
    const origin = `http://127.0.0.1:${address.port}`;
    for (const route of [issue, review, `${base}/issues/comments/5001`, `${base}/pulls/comments/5001`]) {
      const response = await fetch(origin + route);
      expect(response.status).toBe(200);
      await response.text();
    }
    expect(writeClock).not.toHaveBeenCalled();
    expect(recordOutcome).not.toHaveBeenCalled();
    expect(observeAuthenticationFailure).not.toHaveBeenCalled();
    const refusal = await fetch(origin + issue, {method: 'POST'});
    expect(refusal.status).toBe(401);
    await refusal.text();
    expect(observeAuthenticationFailure).toHaveBeenCalledWith(
      'rest',
      {kind: 'anonymous'},
      '/repos/:owner/:repo/issues/:number/comments',
      undefined
    );
    for (const status of [503, 201]) {
      const response = await fetch(origin + issue, {
        method: 'POST',
        headers: {'content-type': 'application/json', 'x-simulacat-actor': 'user:writer'},
        body: JSON.stringify({body: 'reply'})
      });
      expect(response.status).toBe(status);
      await response.text();
    }
    expect(observeAuthenticationFailure).toHaveBeenCalledTimes(1);
    expect(writeClock).toHaveBeenCalledTimes(2);
    expect(recordOutcome.mock.calls).toEqual([
      ['issue', 'refused', 401],
      ['issue', 'before', 503],
      ['issue', 'created', 201]
    ]);
  } finally {
    listener.close();
    await server.ensureClose();
  }
});
