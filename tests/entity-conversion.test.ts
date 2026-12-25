/** @file Initial-state schema transformations and keyed store conversion. */
import {beforeEach, describe, expect, it} from 'bun:test';
import {
  githubBranchSchema,
  convertObjByKey,
  convertInitialStateToStoreState,
  githubCommitSchema,
  githubInitialStoreSchema,
  githubIssueSchema,
  githubPullRequestSchema,
  githubRefSchema,
  githubRepositorySchema
} from '../src/store/entities.ts';
import {resetNextRepositoryId} from '../src/store/entities/repository.ts';
import {
  branchUrlFields,
  commitUrlFields,
  issueUrlFields,
  pullRequestUrlFields,
  refUrlFields,
  repositoryUrlFields
} from '../src/urls/index.ts';
import {
  parseGithubInitialStore,
  buildGithubInitialStore,
  expectFieldsAbsent,
  requireStoreState
} from './support/entity-store.ts';

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: legacy schema transform suite kept intact for coverage.
describe('initialState schema transforms', () => {
  beforeEach(() => {
    resetNextRepositoryId();
  });

  it('creates installation fixtures for each seeded organization', () => {
    const parsed = parseGithubInitialStore();

    expect(parsed.installations).toHaveLength(1);
    expect(parsed.installations[0]).toEqual(
      expect.objectContaining({
        account: 'test-org',
        target_type: 'Organization'
      })
    );
  });

  it('assigns deterministic unique ids to synthesized installations', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        organizations: [
          {id: 4401, login: 'test-org'},
          {id: 4402, login: 'other-org'}
        ],
        installations: [
          {
            id: 2000,
            account: 'existing-account',
            target_id: 9999,
            target_type: 'Organization'
          }
        ]
      }
    });

    expect(parsed.installations.map((installation) => installation.id)).toEqual([2000, 2001, 2002]);
    expect(new Set(parsed.installations.map((installation) => installation.id)).size).toBe(parsed.installations.length);
  });

  it('assigns deterministic ids to caller-provided installations missing ids', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        organizations: [
          {id: 4401, login: 'test-org'},
          {id: 4402, login: 'other-org'}
        ],
        installations: [
          {
            account: 'existing-account',
            target_id: 9999,
            target_type: 'Organization'
          }
        ]
      }
    });
    const store = requireStoreState(convertInitialStateToStoreState(parsed));

    expect(parsed.installations.map((installation) => installation.id)).toEqual([2000, 2001, 2002]);
    expect(Object.keys(store.installations)).toEqual(['2000', '2001', '2002']);
    expect(store.installations['2000']).toEqual(
      expect.objectContaining({
        id: 2000,
        account: 'existing-account'
      })
    );
  });

  it('preserves caller-supplied installation fields', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        installations: [
          {
            id: 4242,
            account: 'test-org',
            access_tokens_url: 'https://example.test/custom/access_tokens',
            repositories_url: 'https://example.test/custom/repositories',
            html_url: 'https://example.test/custom/html'
          }
        ]
      }
    });

    expect(parsed.installations).toEqual([
      expect.objectContaining({
        id: 4242,
        access_tokens_url: 'https://example.test/custom/access_tokens',
        repositories_url: 'https://example.test/custom/repositories',
        html_url: 'https://example.test/custom/html'
      })
    ]);
  });

  it('does not mutate the caller-provided installations array', () => {
    const installations = [
      {
        id: 4242,
        account: 'test-org',
        access_tokens_url: 'https://example.test/custom/access_tokens',
        repositories_url: 'https://example.test/custom/repositories',
        html_url: 'https://example.test/custom/html'
      }
    ];
    const input = buildGithubInitialStore({storeOverrides: {installations}});

    githubInitialStoreSchema.parse(input);

    expect(installations).toEqual([
      expect.objectContaining({
        id: 4242,
        account: 'test-org',
        access_tokens_url: 'https://example.test/custom/access_tokens',
        repositories_url: 'https://example.test/custom/repositories',
        html_url: 'https://example.test/custom/html'
      })
    ]);
  });

  it('normalizes repository fields needed by REST and GraphQL responses', () => {
    const parsed = parseGithubInitialStore();
    const repository = parsed.repositories[0];

    if (!repository) {
      throw new Error('expected seeded repository to be present');
    }
    expect(repository.full_name).toBe('test-org/test-repo');
    expectFieldsAbsent(repository, repositoryUrlFields);
    expect(repository.visibility).toBe('public');
  });

  it('preserves caller-supplied repository URL overrides', () => {
    const repository = githubRepositorySchema.parse({
      owner: 'test-org',
      name: 'test-repo',
      permissions: {},
      html_url: 'https://example.test/custom/repo',
      mirror_url: null,
      homepage: null
    });

    expect(repository.html_url).toBe('https://example.test/custom/repo');
    expect(repository.mirror_url).toBeNull();
    expect(repository.homepage).toBeNull();
  });

  it('keeps parsed early entities host-agnostic when URL fields are omitted', () => {
    const commit = githubCommitSchema.parse({owner: 'test-org', repo: 'test-repo', sha: 'abc123'});
    const ref = githubRefSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      qualifiedName: 'main',
      object: {sha: 'abc123'}
    });
    const branch = githubBranchSchema.parse({owner: 'test-org', repo: 'test-repo', name: 'main'});
    const issue = githubIssueSchema.parse({owner: 'test-org', repo: 'test-repo', number: 2, title: 'Bug'});
    const pullRequest = githubPullRequestSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      number: 3,
      title: 'Patch',
      base: {ref: 'main', sha: 'abc123'},
      head: {ref: 'feature/ref-safe', sha: 'def456'}
    });

    expectFieldsAbsent(commit, commitUrlFields);
    expect(commit.commit.tree).not.toHaveProperty('url');
    expect(commit.commit.parents).toEqual([]);
    expect(commit.parents).toEqual([]);
    expectFieldsAbsent(ref, refUrlFields);
    expect(ref.object).not.toHaveProperty('url');
    expectFieldsAbsent(branch, branchUrlFields);
    expect(branch.commit).not.toHaveProperty('url');
    expectFieldsAbsent(issue, issueUrlFields);
    expectFieldsAbsent(pullRequest, pullRequestUrlFields);
  });

  it('preserves caller-supplied repository and organization ids', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        organizations: [{id: 4401, login: 'test-org'}],
        repositories: [{id: 3301, owner: 'test-org', name: 'test-repo'}]
      }
    });

    expect(parsed.organizations[0]?.id).toBe(4401);
    expect(parsed.repositories[0]?.id).toBe(3301);
  });

  it('assigns distinct generated ids to multiple seeded repositories', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        repositories: [
          {owner: 'test-org', name: 'test-repo'},
          {owner: 'test-org', name: 'second-repo'}
        ],
        branches: [
          {owner: 'test-org', repo: 'test-repo', name: 'main'},
          {owner: 'test-org', repo: 'second-repo', name: 'main'}
        ]
      }
    });

    const firstRepository = parsed.repositories[0];
    const secondRepository = parsed.repositories[1];

    if (!firstRepository || !secondRepository) {
      throw new Error('expected seeded repositories to be present');
    }

    expect(firstRepository.id).not.toBe(secondRepository.id);
    expect(firstRepository.full_name).toBe('test-org/test-repo');
    expect(secondRepository.full_name).toBe('test-org/second-repo');
    expectFieldsAbsent(firstRepository, repositoryUrlFields);
    expectFieldsAbsent(secondRepository, repositoryUrlFields);
  });

  it('rejects duplicate keyed entities instead of overwriting them', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        repositories: [
          {owner: 'test-org', name: 'test-repo'},
          {owner: 'test-org', name: 'test-repo'}
        ],
        branches: [
          {owner: 'test-org', repo: 'test-repo', name: 'main'},
          {owner: 'test-org', repo: 'test-repo', name: 'release'}
        ]
      }
    });

    expect(() => convertInitialStateToStoreState(parsed)).toThrow('Duplicate key "test-org/test-repo"');
  });

  it('converts early entity arrays into owner-scoped keyed tables', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        organizations: [{login: 'test-org'}, {login: 'other-org'}],
        repositories: [
          {owner: 'test-org', name: 'same-repo'},
          {owner: 'other-org', name: 'same-repo'}
        ],
        branches: [
          {owner: 'test-org', repo: 'same-repo', name: 'main'},
          {owner: 'other-org', repo: 'same-repo', name: 'main'}
        ],
        commits: [
          {owner: 'test-org', repo: 'same-repo', sha: 'abc123'},
          {owner: 'other-org', repo: 'same-repo', sha: 'abc123'}
        ],
        refs: [
          {owner: 'test-org', repo: 'same-repo', qualifiedName: 'main', object: {sha: 'abc123'}},
          {owner: 'other-org', repo: 'same-repo', qualifiedName: 'main', object: {sha: 'abc123'}}
        ],
        issues: [
          {owner: 'test-org', repo: 'same-repo', number: 1, title: 'Test issue'},
          {owner: 'other-org', repo: 'same-repo', number: 1, title: 'Other issue'}
        ],
        pullRequests: [
          {
            owner: 'test-org',
            repo: 'same-repo',
            number: 2,
            title: 'Test pull request',
            base: {ref: 'main', sha: 'abc123'},
            head: {ref: 'feature', sha: 'def456'}
          },
          {
            owner: 'other-org',
            repo: 'same-repo',
            number: 2,
            title: 'Other pull request',
            base: {ref: 'main', sha: 'abc123'},
            head: {ref: 'feature', sha: 'def456'}
          }
        ]
      }
    });
    const store = requireStoreState(convertInitialStateToStoreState(parsed));

    expect(store.refs['test-org/same-repo:main']?.owner).toBe('test-org');
    expect(store.refs['other-org/same-repo:main']?.owner).toBe('other-org');
    expect(store.commits['test-org/same-repo:abc123']?.owner).toBe('test-org');
    expect(store.issues['test-org/same-repo#1']?.title).toBe('Test issue');
    expect(store.pullRequests['other-org/same-repo!2']?.title).toBe('Other pull request');
  });

  it('rejects duplicate early entity keys', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        refs: [
          {owner: 'test-org', repo: 'test-repo', qualifiedName: 'main', object: {sha: 'abc123'}},
          {owner: 'test-org', repo: 'test-repo', qualifiedName: 'main', object: {sha: 'def456'}}
        ]
      }
    });

    expect(() => convertInitialStateToStoreState(parsed)).toThrow('Duplicate key "test-org/test-repo:main"');
  });

  it('rejects a branch and tag with the same canonical store key', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        refs: [
          {
            owner: 'test-org',
            repo: 'test-repo',
            qualifiedName: 'ignored',
            ref: 'refs/heads/v1',
            object: {type: 'commit', sha: 'branch-sha'}
          },
          {
            owner: 'test-org',
            repo: 'test-repo',
            qualifiedName: 'ignored',
            ref: 'refs/tags/v1',
            object: {type: 'commit', sha: 'tag-sha'}
          }
        ]
      }
    });

    expect(() => convertInitialStateToStoreState(parsed)).toThrow('Duplicate key "test-org/test-repo:v1"');
  });
});

describe('convertObjByKey', () => {
  it('uses a null-prototype object for keyed results', () => {
    const keyedObjects = convertObjByKey([{name: 'prototype-guard'}], () => '__proto__');

    expect(Object.getPrototypeOf(keyedObjects)).toBeNull();
    expect(Object.getOwnPropertyDescriptor(keyedObjects, '__proto__')?.value).toEqual({name: 'prototype-guard'});
  });
});
