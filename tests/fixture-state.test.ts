/** @file Tests deterministic fixture policy state and transitions. */

import {describe, expect, it} from 'bun:test';
import {advance, fixtureSha, initialState, timestampOf, type ScenarioTables} from '../src/fixtures/state.ts';

describe('fixture policy state', () => {
  it('starts with empty tables, identifiers at one, and the default epoch', () => {
    const state = initialState();

    expect(state.tables).toEqual({
      users: [],
      installations: [],
      organizations: [],
      repositories: [],
      branches: [],
      blobs: [],
      refs: [],
      commits: [],
      issues: [],
      pullRequests: []
    });
    expect(state.policy).toEqual({
      epochMs: Date.parse('2024-01-01T00:00:00.000Z'),
      tick: 0,
      nextAccountId: 1,
      nextRepositoryId: 1,
      nextIssueId: 1,
      nextPullRequestId: 1,
      nextInstallationId: 1
    });
    expect(timestampOf(state.policy)).toBe('2024-01-01T00:00:00.000Z');
    expect(timestampOf(initialState('2024-01-02T03:04:05.000Z').policy)).toBe('2024-01-02T03:04:05.000Z');
  });

  it('appends rows, advances each id sequence, and leaves prior state intact', () => {
    const state = initialState();
    const changes = {
      users: [{id: 4, login: 'alice', organizations: []}],
      organizations: [{id: 7, login: 'acme'}],
      repositories: [{id: 10, name: 'widgets', owner: 'acme'}],
      issues: [{id: 13, owner: 'acme', repo: 'widgets', number: 1, title: 'Bug'}],
      pullRequests: [
        {
          id: 16,
          owner: 'acme',
          repo: 'widgets',
          number: 2,
          title: 'Fix',
          base: {ref: 'main', sha: 'base-sha'},
          head: {ref: 'feature', sha: 'head-sha'}
        }
      ],
      installations: [{id: 19, account: 'acme'}]
    } satisfies Partial<ScenarioTables>;
    const next = advance(state, changes);

    expect(next.tables.users).toEqual(changes.users);
    expect(next.tables.organizations).toEqual(changes.organizations);
    expect(state.tables.users).toEqual([]);
    expect(next.policy).toEqual({
      ...state.policy,
      tick: 1,
      nextAccountId: 8,
      nextRepositoryId: 11,
      nextIssueId: 14,
      nextPullRequestId: 17,
      nextInstallationId: 20
    });
    expect(timestampOf(next.policy)).toBe('2024-01-01T00:00:01.000Z');
  });
});

describe('fixture digests', () => {
  it('hashes coordinates stably without ambiguous concatenations', () => {
    const coordinates = ['acme', 'widgets', 'feature/login'];
    const digest = fixtureSha(coordinates);
    const splitAtDifferentCoordinate = fixtureSha(['a', 'bc']);
    const splitAtDifferentCharacter = fixtureSha(['ab', 'c']);
    const loneSurrogate = fixtureSha(['\uD800']);
    const replacementCharacter = fixtureSha(['\uFFFD']);

    expect(digest).toBe(fixtureSha([...coordinates]));
    expect(digest).toMatch(/^[a-f0-9]{40}$/);
    expect(splitAtDifferentCoordinate).not.toBe(splitAtDifferentCharacter);
    expect(loneSurrogate).not.toBe(replacementCharacter);
  });
});
