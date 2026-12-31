/** @file Checks generated scenarios, converted integrity and input preservation. */
import {describe, expect, it} from 'bun:test';
import fc from 'fast-check';
import {propertyTestSeed} from './support/property-test-seed.ts';
import {githubInitialStoreSchema, convertInitialStateToStoreState} from '../src/store/entities.ts';
import {findStoreIntegrityViolations} from '../src/fixtures/integrity.ts';
import type {InitialState} from '../src/index.ts';
import {
  blobStoreKey,
  branchStoreKey,
  issueStoreKey,
  pullRequestStoreKey,
  refStoreKey,
  repositoryStoreKey
} from '../src/store/keys.ts';
import {fixtureIntegrityOracle} from './support/fixture-integrity-oracle.ts';
import {runScenario, scenarioCalls} from './support/fixture-scenario-arbitraries.ts';

type Handles = ReturnType<typeof runScenario>['handles'];
/** Checks all input and parsed tables, including any synthesized rows. */
function lengths(store: InitialState) {
  return Object.entries(store)
    .map(([key, rows]) => [key, rows?.length])
    .toSorted();
}

/** Reduces findings to the fields shared by both integrity implementations. */
function signature(items: readonly {code: string; entity: string}[]) {
  return items.map(({code, entity}) => `${code}:${entity}`).toSorted();
}

describe('fixture scenario properties', () => {
  it('keeps every generated state intact and both integrity oracles agree', () => {
    fc.assert(fc.property(scenarioCalls, assertGeneratedScenario), {seed: propertyTestSeed, numRuns: 200});
  });

  it('detects generated one-row corruptions after parse and conversion', () => {
    fc.assert(fc.property(scenarioCalls, fc.constantFrom(...corruptions), assertCorruption), {
      seed: propertyTestSeed,
      numRuns: 200
    });
  });
});

/** Checks one generated scenario against preservation and both relation oracles. */
function assertGeneratedScenario(calls: Parameters<typeof runScenario>[0]): void {
  const withFailures = runScenario(calls, true);
  expect(withFailures.initialState).toEqual(runScenario(calls).initialState);
  const parsed = githubInitialStoreSchema.parse(withFailures.initialState);
  expect(parsed).toMatchObject(withFailures.initialState);
  expect(lengths(parsed)).toEqual(lengths(withFailures.initialState));
  const tables = convertInitialStateToStoreState(parsed);
  if (!tables) throw new Error('Generated scenario did not convert.');
  const production = findStoreIntegrityViolations(tables);
  const independent = fixtureIntegrityOracle(tables);
  expect(signature(production)).toEqual(signature(independent));
  expect(production).toEqual([]);
  expectHandlesResolve(withFailures.handles, tables);
}

/** Confirms every returned typed coordinate resolves through its production key. */
function expectHandlesResolve(
  handles: Handles,
  tables: NonNullable<ReturnType<typeof convertInitialStateToStoreState>>
) {
  for (const row of handles.users) expect(tables.users[row.login]?.login).toBe(row.login);
  for (const row of handles.organizations) expect(tables.organizations[row.login]?.login).toBe(row.login);
  for (const row of handles.repositories)
    expect(tables.repositories[repositoryStoreKey(row)]).toMatchObject({owner: row.owner, name: row.name});
  expectGitRows(handles, tables);
}

/** Matches repository-scoped coordinates without conflating tag and branch names. */
function expectGitRows(handles: Handles, tables: NonNullable<ReturnType<typeof convertInitialStateToStoreState>>) {
  for (const row of handles.branches)
    expect(tables.branches[branchStoreKey(row)]).toMatchObject({owner: row.owner, repo: row.repo, name: row.name});
  for (const row of handles.tags)
    expect(tables.refs[refStoreKey({...row, qualifiedName: row.name})]).toMatchObject({
      owner: row.owner,
      repo: row.repo,
      qualifiedName: row.name
    });
  for (const row of handles.blobs)
    expect(tables.blobs[blobStoreKey(row)]).toMatchObject({owner: row.owner, repo: row.repo, path: row.path});
  for (const row of handles.issues)
    expect(tables.issues[issueStoreKey(row)]).toMatchObject({owner: row.owner, repo: row.repo, number: row.number});
  for (const row of handles.pullRequests)
    expect(tables.pullRequests[pullRequestStoreKey(row)]).toMatchObject({
      owner: row.owner,
      repo: row.repo,
      number: row.number
    });
}

/** Checks one deliberately broken relation against independent diagnostics. */
function assertCorruption(calls: Parameters<typeof runScenario>[0], corruption: Corruption): void {
  const initialState = structuredClone(runScenario(calls).initialState);
  corruption.apply(initialState);
  const parsed = githubInitialStoreSchema.parse(initialState);
  const tables = convertInitialStateToStoreState(parsed);
  if (!tables) throw new Error(`${corruption.name} did not convert.`);
  const production = findStoreIntegrityViolations(tables);
  const independent = fixtureIntegrityOracle(tables);
  expect(signature(production)).toEqual(signature(independent));
  expect(production.map(({code}) => code)).toContain(corruption.code);
  expect(independent.map(({code}) => code)).toContain(corruption.code);
}

type Corruption = {
  name: string;
  code: 'unknown-reference' | 'invalid-relation' | 'duplicate';
  apply(state: InitialState): void;
};
/** Pairs each mutation with the expected diagnostic. */
function corrupt(name: string, code: Corruption['code'], apply: Corruption['apply']): Corruption {
  return {name, code, apply};
}
const corruptions = [
  corrupt('unknown blob repository', 'unknown-reference', (state) => {
    rowAt(state.blobs).repo = 'ghost';
  }),
  corrupt('unknown owner', 'unknown-reference', (state) => {
    rowAt(state.repositories).owner = 'ghost';
  }),
  corrupt('unknown author', 'unknown-reference', (state) => {
    rowAt(state.issues).user = {login: 'ghost'};
  }),
  corrupt('unknown membership', 'unknown-reference', (state) => {
    rowAt(state.users).organizations.push('ghost');
  }),
  corrupt('wrong installation', 'invalid-relation', (state) => {
    rowAt(state.installations).target_id = 9999;
  }),
  corrupt('missing head ref', 'unknown-reference', (state) => {
    const {head} = rowAt(state.pullRequests);
    state.refs = state.refs?.filter(
      (ref) => ref.owner !== head.owner || ref.repo !== head.repo || ref.qualifiedName !== head.ref
    );
  }),
  corrupt('wrong head SHA', 'invalid-relation', (state) => {
    const {head} = rowAt(state.pullRequests);
    head.sha = alternateSha(head.sha);
  }),
  corrupt('foreign base', 'invalid-relation', (state) => {
    const pr = rowAt(state.pullRequests);
    pr.base = {...pr.head};
  }),
  corrupt('dangling parent', 'unknown-reference', (state) => {
    rowAt(state.commits).parents = [{sha: 'd'.repeat(40)}];
  }),
  corrupt('padded number collision', 'duplicate', (state) => {
    Object.assign(rowAt(state.issues), {owner: ' acme ', repo: 'widgets', number: 1});
  }),
  corrupt('case-only account duplicate', 'duplicate', (state) => {
    state.users.push({...rowAt(state.users), login: 'Alice'});
  })
];

/** Resolves the selected generated corruption target. */
function rowAt<T>(items: readonly T[] | undefined): T {
  const row = items?.[0];
  if (row === undefined) throw new Error('Generated scenario lacks a required corruption target.');
  return row;
}
/** Returns a distinct fixed-width SHA for the mismatched-endpoint mutation. */
function alternateSha(sha: string): string {
  return sha === '0'.repeat(40) ? '1'.repeat(40) : '0'.repeat(40);
}
