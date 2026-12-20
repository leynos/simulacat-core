/** @file Check command outcomes and fault budgets independently of HTTP routing. */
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
    const append = mock(() => Promise.resolve(seed));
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

it('reports a rejected persistence operation instead of an after fault', async () => {
  const port = {
    takeFault: createFaultTaker([{phase: 'after', path, times: 1, method: 'POST', status: 503}]),
    append: async (): Promise<undefined> => {},
    validate: () => {}
  };
  expect(await commitComment(port, command)).toEqual({
    outcome: 'conflict',
    status: 409,
    message: 'Comment write failed'
  });
});
