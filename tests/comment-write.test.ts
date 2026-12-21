/**
 * @file Check command outcomes and fault budgets independently of HTTP routing.
 *
 * Exercise the REST write coordinator with a controlled persistence port and
 * the fault selector. These cases distinguish rejection before storage from a
 * lost acknowledgement.
 */
import {expect, it, mock} from 'bun:test';
import {createFaultTaker} from '../src/rest/comment-faults.ts';
import {commitComment} from '../src/rest/comment-write.ts';
import {CommentDomainError} from '../src/store/comment-domain.ts';
import {base, seed} from './reply-fixtures.ts';

const path = `${base}/issues/123/comments`;
const command = {kind: 'issue', path, draft: seed} as const;

for (const phase of ['before', 'after'] as const) {
  it(`takes the ${phase} fault only after validation and spends it once`, async () => {
    const takeFault = createFaultTaker([{phase, path, times: 1, method: 'POST', status: 503}]);
    const append = mock(() => Promise.resolve({ok: true as const, comment: seed}));
    const validate = mock(() => {});
    validate.mockImplementationOnce(() => {
      throw new CommentDomainError('unknown-target', 'Missing discussion');
    });
    const port = {takeFault, append, validate};
    expect(await commitComment(port, command)).toMatchObject({outcome: 'refused', status: 404});
    expect(append).not.toHaveBeenCalled();
    expect(await commitComment(port, command)).toEqual({outcome: phase, status: 503, message: 'Simulated failure'});
    expect(append).toHaveBeenCalledTimes(phase === 'before' ? 0 : 1);
    expect(await commitComment(port, command)).toEqual({outcome: 'created', item: seed});
    expect(append).toHaveBeenCalledTimes(phase === 'before' ? 1 : 2);
  });
}

for (const [error, outcome, status] of [
  [new CommentDomainError('duplicate-id', 'sensitive'), 'conflict', 409],
  [new CommentDomainError('unknown-author', 'sensitive'), 'refused', 401],
  [new CommentDomainError('invalid-command', 'sensitive'), 'refused', 422],
  [new CommentDomainError('unknown-target', 'sensitive'), 'refused', 404],
  [new CommentDomainError('invalid-root', 'sensitive'), 'refused', 404],
  [new CommentDomainError('unknown-root', 'sensitive'), 'refused', 404],
  [{kind: 'write-failure'}, 'write-failure', 500],
  [{kind: 'unset-result'}, 'write-failure', 500]
] as const) {
  const reason = error instanceof CommentDomainError ? error.reason : error.kind;
  it(`reports ${reason} before considering an after fault`, async () => {
    const port = {
      takeFault: createFaultTaker([{phase: 'after', path, times: 1, method: 'POST', status: 503}]),
      append: () => Promise.resolve({ok: false as const, error}),
      validate: () => {}
    };
    const result = await commitComment(port, command);
    expect(result).toMatchObject({outcome, status});
    expect(JSON.stringify(result)).not.toContain('sensitive');
  });
}
