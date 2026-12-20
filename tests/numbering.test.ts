/** @file Checks exact allocation against an independent per-repository set model. */
import {describe, expect, it} from 'bun:test';
import fc from 'fast-check';
import {propertyTestSeed} from './support/property-test-seed.ts';
import {allocateRepositoryNumber} from '../src/fixtures/numbering.ts';
import {allocateNumber} from '../src/store/entities/numbering.ts';

const repository = {owner: 'org', repo: 'app'};
const limit = 2_147_483_647;
const invalid = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, limit + 1, Number.MAX_SAFE_INTEGER];

/** Builds the projection consumed by the guard, including a different owner's row. */
function tablesOf(numbers: number[]) {
  const issues = numbers.map((number) => ({...repository, number}));
  return {issues, pullRequests: [{...repository, owner: 'other', number: limit}]};
}

describe('shared repository numbering', () => {
  it('uses the maximum across both tables and keeps explicit gaps available', () => {
    const tables = tablesOf([1]);
    tables.pullRequests.push({...repository, number: 3});
    expect(allocateNumber([], {tag: 'auto'})).toEqual({tag: 'ok', value: 1});
    expect(allocateNumber([1, 3], {tag: 'auto'})).toEqual({tag: 'ok', value: 4});
    expect(allocateRepositoryNumber({tables, repository})).toEqual({tag: 'ok', value: 4});
    expect(allocateRepositoryNumber({tables, repository, requested: 2})).toEqual({tag: 'ok', value: 2});
    expect(allocateNumber([3], {tag: 'explicit', value: 3})).toEqual({tag: 'error', reason: 'in-use'});
    expect(allocateNumber([limit], {tag: 'auto'})).toEqual({tag: 'error', reason: 'exhausted'});
    expect(allocateNumber([], {tag: 'explicit', value: limit + 1})).toEqual({tag: 'error', reason: 'out-of-range'});
  });

  it('includes padded input rows in the canonical repository projection', () => {
    const tables = tablesOf([]);
    tables.issues.push({owner: ' org ', repo: ' app ', number: 1});
    expect(allocateRepositoryNumber({tables, repository})).toEqual({tag: 'ok', value: 2});
  });

  it.each(invalid)('rejects %s before it reaches the integer model', (value) => {
    const request = allocateRepositoryNumber({tables: tablesOf([]), repository, requested: value});
    const corrupted = allocateRepositoryNumber({tables: tablesOf([value]), repository});
    for (const result of [request, corrupted]) expect(result).toMatchObject({tag: 'error', code: 'invalid-number'});
  });

  it('checks boundaries in stored rows of either kind', () => {
    fc.assert(
      fc.property(fc.constantFrom(...invalid, limit), fc.boolean(), (number, issue) => {
        const tables = tablesOf([]);
        const rows = issue ? tables.issues : tables.pullRequests;
        rows.push({...repository, number});
        const reason = number === limit ? 'exhausted' : 'invalid stored number';
        expect(allocateRepositoryNumber({tables, repository})).toEqual({tag: 'error', code: 'invalid-number', reason});
      }),
      {seed: propertyTestSeed, numRuns: 500}
    );
  });

  it('preserves the set model through mixed allocations and failures', () => {
    const request = fc.oneof(fc.constant(null), fc.integer({min: 1, max: 30}), fc.constantFrom(...invalid, limit));
    fc.assert(
      fc.property(fc.array(request, {minLength: 1, maxLength: 25}), (requests) => {
        checkSequence(requests);
      }),
      {seed: propertyTestSeed, numRuns: 500}
    );
  });
});

/** Checks allocation against a set independent of the two persisted tables. */
function checkSequence(requests: (number | null)[]) {
  const used = new Set<number>();
  const tables = tablesOf([]);
  for (const [index, requested] of requests.entries()) {
    const value = requested ?? Math.max(0, ...used) + 1;
    const valid = isValid(value);
    const result = allocateRepositoryNumber({tables, repository, requested: requested ?? undefined});
    if (!valid || used.has(value)) {
      expect(result).toMatchObject({tag: 'error', code: 'invalid-number'});
      continue;
    }
    expect(result).toEqual({tag: 'ok', value});
    used.add(value);
    const rows = index % 2 === 0 ? tables.issues : tables.pullRequests;
    rows.push({...repository, number: value});
  }
}

/** Models the inclusive GraphQL range independently. */
function isValid(value: number) {
  return Number.isSafeInteger(value) && value >= 1 && value <= limit;
}
