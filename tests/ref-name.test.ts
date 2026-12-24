/** @file Tests Git ref normalization and schema agreement. */

import {describe, expect, it} from 'bun:test';
import fc from 'fast-check';
import {propertyTestSeed} from './support/property-test-seed.ts';
import {normalizeGitRefPath} from '../src/rest/utils.ts';
import {githubRefSchema} from '../src/store/entities.ts';
import {normalizeRefName, refLookupNameFromRestPath} from '../src/store/entities/ref-name.ts';

const refName = fc.stringMatching(/^[a-z][a-z0-9_-]{0,20}$/);

/** Builds ref input with a separate value to prove the ref field takes precedence. */
const refFixture = (raw: string, type: 'commit' | 'tag' = 'commit') => ({
  owner: 'acme',
  repo: 'widgets',
  qualifiedName: 'ignored',
  ref: raw,
  object: {type, sha: 'commit-sha'}
});

/** Checks a schema ref's canonical coordinates and reparse stability. */
const expectCanonicalSchemaRef = (raw: string, type: 'commit' | 'tag', name: string, ref: string) => {
  const parsed = githubRefSchema.parse(refFixture(raw, type));

  expect(parsed.qualifiedName).toBe(name);
  expect(parsed.ref).toBe(ref);
  expect(githubRefSchema.parse(parsed)).toEqual(parsed);
};

const refRunOptions = {seed: propertyTestSeed, numRuns: 40};

/** Counts the actual completed checks in a seeded generator class. */
function countCases<T>(arbitrary: fc.Arbitrary<T>, check: (input: T) => void) {
  let runs = 0;
  fc.assert(
    fc.property(arbitrary, (input) => {
      check(input);
      runs += 1;
    }),
    refRunOptions
  );
  return runs;
}

const refClasses = {
  /** Normalizes generated short names and preserves schema coordinates. */
  short() {
    return countCases(refName, (name) => {
      const result = normalizeRefName(name, 'commit');

      expect(result).toEqual({tag: 'ok', qualifiedName: name, ref: `refs/heads/${name}`});
      expectCanonicalSchemaRef(name, 'commit', name, `refs/heads/${name}`);
    });
  },
  /** Normalizes generated branch refs. */
  branch() {
    return countCases(refName, (name) => {
      const raw = `refs/heads/${name}`;

      expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'ok', qualifiedName: name, ref: raw});
      expectCanonicalSchemaRef(raw, 'commit', name, raw);
    });
  },
  /** Normalizes generated tag refs and short tag names. */
  tag() {
    return countCases(refName, (name) => {
      const raw = `refs/tags/${name}`;

      expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'ok', qualifiedName: name, ref: raw});
      expectCanonicalSchemaRef(raw, 'commit', name, raw);
      expect(normalizeRefName(name, 'tag')).toEqual({tag: 'ok', qualifiedName: name, ref: raw});
      expectCanonicalSchemaRef(name, 'tag', name, raw);
    });
  },
  /** Preserves generated refs in other namespaces. */
  other() {
    expectCanonicalSchemaRef('refs/pull/1/head', 'commit', 'refs/pull/1/head', 'refs/pull/1/head');
    return countCases(fc.integer({min: 1, max: 1_000_000}), (number) => {
      const raw = `refs/pull/${number}/head`;

      expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'ok', qualifiedName: raw, ref: raw});
      expectCanonicalSchemaRef(raw, 'commit', raw, raw);
    });
  },
  /** Rejects generated nested namespaces. */
  nested() {
    const raw = 'refs/heads/refs/heads/main';
    expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'error', reason: 'nested-namespace'});
    expect(githubRefSchema.safeParse(refFixture(raw)).success).toBe(false);
    return countCases(refName, (name) => {
      const branch = `refs/heads/refs/${name}`;
      const tag = `refs/tags/refs/${name}`;

      expect(normalizeRefName(branch, 'commit')).toEqual({tag: 'error', reason: 'nested-namespace'});
      expect(normalizeRefName(tag, 'commit')).toEqual({tag: 'error', reason: 'nested-namespace'});
      expect(githubRefSchema.safeParse(refFixture(branch)).success).toBe(false);
      expect(githubRefSchema.safeParse(refFixture(tag)).success).toBe(false);
    });
  },
  /** Rejects generated reserved namespace forms. */
  reserved() {
    return countCases(fc.constantFrom('refs/', 'refs/heads', 'refs/tags'), (raw) => {
      expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'error', reason: 'reserved'});
      expect(githubRefSchema.safeParse(refFixture(raw)).success).toBe(false);
    });
  },
  /** Preserves astral and unpaired surrogate characters in names. */
  unicode() {
    return countCases(fc.constantFrom('🧭', '\uD800', '\uDC00'), (character) => {
      const name = `feature-${character}`;
      const result = normalizeRefName(name, 'commit');

      expect(result).toEqual({tag: 'ok', qualifiedName: name, ref: `refs/heads/${name}`});
      expectCanonicalSchemaRef(name, 'commit', name, `refs/heads/${name}`);
    });
  }
};

it('checks every ref class and requires each to exceed ten percent of runs', () => {
  const counts = Object.entries(refClasses).map(([name, check]) => ({name, runs: check()}));
  expect(counts).toHaveLength(7);
  const total = counts.reduce((sum, entry) => sum + entry.runs, 0);
  for (const {name, runs} of counts) {
    expect(runs, name).toBe(refRunOptions.numRuns);
    expect(runs / total, name).toBeGreaterThan(0.1);
  }
});

describe('ref name validation', () => {
  it('rejects reserved ref spellings', () => {
    for (const raw of ['refs/', 'refs/heads', 'refs/tags']) {
      expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'error', reason: 'reserved'});
      expect(githubRefSchema.safeParse(refFixture(raw)).success).toBe(false);
    }
  });

  it('normalizes full REST names and rejects nested or empty suffixes', () => {
    const full = 'refs/heads/feature/x';
    expect(normalizeGitRefPath(full)).toBe('feature/x');
    expect(normalizeGitRefPath('refs/tags/v1')).toBe('v1');
    expect(refLookupNameFromRestPath(full)).toEqual({tag: 'found', qualifiedName: 'feature/x'});
    expect(refLookupNameFromRestPath(`refs/heads/${full}`)).toEqual({tag: 'missing'});
    expect(refLookupNameFromRestPath('heads/')).toEqual({tag: 'missing'});
    expect(refLookupNameFromRestPath('tags/')).toEqual({tag: 'missing'});
  });

  it('rejects empty names and retains ref field precedence', () => {
    expect(normalizeRefName('', 'commit')).toEqual({tag: 'error', reason: 'empty'});
    expect(normalizeRefName('refs/heads/', 'commit')).toEqual({tag: 'error', reason: 'empty-name'});
    expect(githubRefSchema.safeParse(refFixture('')).success).toBe(false);
    expect(normalizeRefName('refs/tags/', 'commit')).toEqual({tag: 'error', reason: 'empty-name'});
    expect(githubRefSchema.safeParse(refFixture('refs/heads/')).success).toBe(false);

    const parsed = githubRefSchema.parse(refFixture('refs/heads/main'));
    expect(parsed.qualifiedName).toBe('main');
  });
});
