/**
 * @file Generated properties for listener-local comment ID reservation.
 *
 * Use fast-check to interleave reservations and direct writes against the
 * comment repository. Check each family independently to catch reused IDs.
 */
import {expect, it} from 'bun:test';
import fc from 'fast-check';
import {commentAccessFromRows} from '../src/store/comment-repository.ts';
import {seed} from './reply-fixtures.ts';

type Kind = 'issue' | 'review';
const kindArbitrary = fc.constantFrom<Kind>('issue', 'review');
const idsArbitrary = fc.uniqueArray(fc.integer({min: 1, max: 100_000}), {maxLength: 20});
const operationsArbitrary = fc.array(fc.tuple(kindArbitrary, fc.boolean()), {minLength: 1, maxLength: 40});

it('allocates increasing family-local IDs across seeds, direct writes, and reservations', () => {
  const property = fc.property(idsArbitrary, idsArbitrary, operationsArbitrary, (issueIds, reviewIds, operations) => {
    const rows = {
      issue: issueIds.map((id) => ({...seed, id})),
      review: reviewIds.map((id) => ({...seed, id}))
    };
    // SAFETY: Both lists contain only generated number IDs.
    const reserved = {issue: [] as number[], review: [] as number[]};
    const access = commentAccessFromRows((kind) => rows[kind]);
    for (const [kind, isDirectWrite] of operations) {
      const before = rows[kind].map((item) => item.id);
      if (isDirectWrite) {
        const id = Math.max(0, ...before, ...reserved[kind]) + 1;
        rows[kind].push({...seed, id});
      } else {
        const id = access.reserveId(kind);
        expect(id).toBeGreaterThan(Math.max(0, ...before));
        expect(reserved[kind].every((previous) => previous < id)).toBe(true);
        expect(before).not.toContain(id);
        reserved[kind].push(id);
      }
    }
    expect(new Set(reserved.issue).size).toBe(reserved.issue.length);
    expect(new Set(reserved.review).size).toBe(reserved.review.length);
  });
  fc.assert(property, {numRuns: 100});
});

it('rejects exhausted family ID space independently', () => {
  const property = fc.property(kindArbitrary, fc.integer({min: 0, max: 10}), (kind, gap) => {
    // SAFETY: These lists hold only copies of the seed fixture.
    const rows = {issue: [] as (typeof seed)[], review: [] as (typeof seed)[]};
    rows[kind].push({...seed, id: Number.MAX_SAFE_INTEGER - gap});
    const access = commentAccessFromRows((family) => rows[family]);
    for (let index = 0; index < gap - 1; index += 1) access.reserveId(kind);
    if (gap > 0) expect(access.reserveId(kind)).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => access.reserveId(kind)).toThrow('Comment ID space exhausted');
    expect(access.reserveId(kind === 'issue' ? 'review' : 'issue')).toBe(1);
  });
  fc.assert(property, {numRuns: 50});
});
