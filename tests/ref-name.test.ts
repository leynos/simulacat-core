/** @file Tests Git ref normalization and schema agreement. */

import {describe, expect, it} from 'bun:test';
import fc from 'fast-check';
import {githubRefSchema} from '../src/store/entities.ts';
import {normalizeRefName} from '../src/store/entities/ref-name.ts';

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

describe('ref name normalization', () => {
  it('normalizes generated short names and preserves schema coordinates', () => {
    fc.assert(
      fc.property(refName, (name) => {
        const result = normalizeRefName(name, 'commit');

        expect(result).toEqual({tag: 'ok', qualifiedName: name, ref: `refs/heads/${name}`});
        expectCanonicalSchemaRef(name, 'commit', name, `refs/heads/${name}`);
      }),
      {numRuns: 40}
    );
  });

  it('normalizes generated branch refs', () => {
    fc.assert(
      fc.property(refName, (name) => {
        const raw = `refs/heads/${name}`;

        expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'ok', qualifiedName: name, ref: raw});
        expectCanonicalSchemaRef(raw, 'commit', name, raw);
      }),
      {numRuns: 40}
    );
  });

  it('normalizes generated tag refs and short tag names', () => {
    fc.assert(
      fc.property(refName, (name) => {
        const raw = `refs/tags/${name}`;

        expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'ok', qualifiedName: name, ref: raw});
        expectCanonicalSchemaRef(raw, 'commit', name, raw);
        expect(normalizeRefName(name, 'tag')).toEqual({tag: 'ok', qualifiedName: name, ref: raw});
        expectCanonicalSchemaRef(name, 'tag', name, raw);
      }),
      {numRuns: 40}
    );
  });

  it('preserves generated refs in other namespaces', () => {
    fc.assert(
      fc.property(fc.integer({min: 1, max: 1_000_000}), (number) => {
        const raw = `refs/pull/${number}/head`;

        expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'ok', qualifiedName: raw, ref: raw});
        expectCanonicalSchemaRef(raw, 'commit', raw, raw);
      }),
      {numRuns: 40}
    );

    expectCanonicalSchemaRef('refs/pull/1/head', 'commit', 'refs/pull/1/head', 'refs/pull/1/head');
  });
});

describe('ref name validation', () => {
  it('rejects generated nested namespaces', () => {
    fc.assert(
      fc.property(refName, (name) => {
        const branch = `refs/heads/refs/${name}`;
        const tag = `refs/tags/refs/${name}`;

        expect(normalizeRefName(branch, 'commit')).toEqual({tag: 'error', reason: 'nested-namespace'});
        expect(normalizeRefName(tag, 'commit')).toEqual({tag: 'error', reason: 'nested-namespace'});
        expect(githubRefSchema.safeParse(refFixture(branch)).success).toBe(false);
        expect(githubRefSchema.safeParse(refFixture(tag)).success).toBe(false);
      }),
      {numRuns: 40}
    );

    const raw = 'refs/heads/refs/heads/main';
    expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'error', reason: 'nested-namespace'});
    expect(githubRefSchema.safeParse(refFixture(raw)).success).toBe(false);
  });

  it('rejects reserved ref spellings', () => {
    for (const raw of ['refs/', 'refs/heads', 'refs/tags']) {
      expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'error', reason: 'reserved'});
      expect(githubRefSchema.safeParse(refFixture(raw)).success).toBe(false);
    }
  });

  it('rejects generated reserved namespace forms', () => {
    fc.assert(
      fc.property(fc.constantFrom('refs/', 'refs/heads', 'refs/tags'), (raw) => {
        expect(normalizeRefName(raw, 'commit')).toEqual({tag: 'error', reason: 'reserved'});
        expect(githubRefSchema.safeParse(refFixture(raw)).success).toBe(false);
      }),
      {numRuns: 40}
    );
  });

  it('preserves astral and unpaired surrogate characters in names', () => {
    fc.assert(
      fc.property(fc.constantFrom('🧭', '\uD800', '\uDC00'), (character) => {
        const name = `feature-${character}`;
        const result = normalizeRefName(name, 'commit');

        expect(result).toEqual({tag: 'ok', qualifiedName: name, ref: `refs/heads/${name}`});
        expectCanonicalSchemaRef(name, 'commit', name, `refs/heads/${name}`);
      }),
      {numRuns: 40}
    );
  });

  it('rejects empty names and retains ref field precedence', () => {
    expect(normalizeRefName('', 'commit')).toEqual({tag: 'error', reason: 'empty'});
    expect(normalizeRefName('refs/heads/', 'commit')).toEqual({tag: 'error', reason: 'empty-name'});
    expect(githubRefSchema.safeParse(refFixture('')).success).toBe(false);
    expect(githubRefSchema.safeParse(refFixture('refs/heads/')).success).toBe(false);

    const parsed = githubRefSchema.parse(refFixture('refs/heads/main'));
    expect(parsed.qualifiedName).toBe('main');
  });
});
