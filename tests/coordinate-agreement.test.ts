/** @file Checks coordinate trimming across GitHub entity schemas. */

import {describe, expect, it} from 'bun:test';
import {
  convertInitialStateToStoreState,
  githubBlobSchema,
  githubBranchSchema,
  githubInitialStoreSchema,
  githubRepositorySchema
} from '../src/store/entities.ts';

describe('entity coordinate agreement', () => {
  it('trims owner and repository coordinates consistently', () => {
    const repository = githubRepositorySchema.parse({id: 1, owner: ' acme ', name: ' widgets '});
    const branch = githubBranchSchema.parse({
      owner: ' acme ',
      repo: ' widgets ',
      name: ' main ',
      commit: {sha: 'commit-sha'}
    });
    const blob = githubBlobSchema.parse({owner: ' acme ', repo: ' widgets ', path: ' README.md '});

    expect([repository.owner, repository.name, repository.full_name]).toEqual(['acme', 'widgets', 'acme/widgets']);
    expect([branch.owner, branch.repo, branch.name]).toEqual(['acme', 'widgets', 'main']);
    expect([blob.owner, blob.repo, blob.path]).toEqual(['acme', 'widgets', ' README.md ']);
  });

  it('rejects duplicate keys produced by trimming raw coordinates', () => {
    const padded = {owner: ' acme ', repo: ' widgets '};
    const canonical = {owner: 'acme', repo: 'widgets'};
    for (const rows of [
      {
        repositories: [
          {id: 1, owner: padded.owner, name: padded.repo},
          {id: 2, owner: canonical.owner, name: canonical.repo}
        ]
      },
      {
        branches: [
          {...padded, name: ' main '},
          {...canonical, name: 'main'}
        ]
      },
      {
        blobs: [
          {...padded, path: 'README.md'},
          {...canonical, path: 'README.md'}
        ]
      }
    ]) {
      const initialState = githubInitialStoreSchema.parse({
        users: [],
        organizations: [],
        repositories: [],
        branches: [],
        blobs: [],
        ...rows
      });
      expect(() => convertInitialStateToStoreState(initialState)).toThrow('Duplicate key');
    }
  });
});
