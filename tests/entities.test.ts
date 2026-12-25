/** @file Unit tests for fixture schemas and their normalized defaults. */
import {describe, expect, it} from 'bun:test';
import {
  githubAppInstallationSchema,
  convertInitialStateToStoreState,
  githubBlobSchema,
  githubCommitSchema,
  githubIssueSchema,
  githubOrganizationSchema,
  githubPullRequestSchema,
  githubRefSchema,
  githubRepositorySchema,
  githubUserSchema
} from '../src/store/entities.ts';
import {issueUrlFields, organizationUrlFields, pullRequestUrlFields} from '../src/urls/index.ts';
import {parseGithubInitialStore, expectFieldsAbsent, requireStoreState} from './support/entity-store.ts';

const organizationLegacyUserUrlFields = [
  'followers_url',
  'following_url',
  'gists_url',
  'starred_url',
  'subscriptions_url',
  'organizations_url',
  'received_events_url'
] as const;

describe('initialState user fields', () => {
  it('preserves all provided fields through to store state', () => {
    const parsed = parseGithubInitialStore({
      userOverrides: {
        id: 99_887_766,
        name: 'dev User',
        email: 'dev@example.io'
      }
    });
    const store = requireStoreState(convertInitialStateToStoreState(parsed));
    const {dev: user} = store.users;

    expect(user).toBeDefined();
    if (!user) {
      throw new Error('expected seeded user to be present');
    }
    expect(user.id).toBe(99_887_766);
    expect(user.login).toBe('dev');
    expect(user.name).toBe('dev User');
    expect(user.email).toBe('dev@example.io');
  });

  it('generates defaults for omitted fields', () => {
    const parsed = parseGithubInitialStore();
    const store = requireStoreState(convertInitialStateToStoreState(parsed));
    const {dev: user} = store.users;

    if (!user) {
      throw new Error('expected seeded user to be present');
    }
    expect(user.id).toBeGreaterThanOrEqual(1000);
    expect(user.email).toContain('@');
  });

  it('rejects blank logins', () => {
    expect(() => githubUserSchema.parse({login: '   ', organizations: []})).toThrow();
  });
});

describe('githubBlobSchema', () => {
  it('accepts path-only blobs', () => {
    const blob = githubBlobSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      path: 'README.md'
    });

    expect(blob.path).toBe('README.md');
    expect(blob.sha).toBeUndefined();
  });

  it('accepts sha-only blobs', () => {
    const blob = githubBlobSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      sha: 'abc123'
    });

    expect(blob.sha).toBe('abc123');
    expect(blob.path).toBeUndefined();
  });

  it('rejects blobs missing both path and sha', () => {
    expect(() =>
      githubBlobSchema.parse({
        owner: 'test-org',
        repo: 'test-repo'
      })
    ).toThrow('Specify the path or sha of the blob');
  });
});

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: legacy early entity schema suite kept intact for coverage.
describe('early entity schemas', () => {
  it('normalizes commit parents precedence without synthesizing parent URLs', () => {
    const commit = githubCommitSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      sha: 'abcdef',
      parents: [{sha: 'parent-top-1'}, {sha: 'parent-top-2', url: 'https://example.test/parent-top-2'}],
      commit: {
        parents: [{sha: 'parent-nested-1'}]
      }
    });

    expect(commit.parents.map((parent) => parent.sha)).toEqual(['parent-top-1', 'parent-top-2']);
    expect(commit.parents[0]).not.toHaveProperty('url');
    expect(commit.parents[1]?.url).toBe('https://example.test/parent-top-2');
    expect(commit.commit.parents).toEqual(commit.parents);
  });

  it('normalizes ref prefixes and precedence without synthesizing object URLs', () => {
    const branchRef = githubRefSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      qualifiedName: 'main',
      object: {type: 'commit', sha: 'commit-sha'}
    });
    const tagRef = githubRefSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      qualifiedName: 'ignored',
      ref: 'v1.0.0',
      object: {type: 'tag', sha: 'tag-sha'}
    });

    expect(branchRef.qualifiedName).toBe('main');
    expect(branchRef.ref).toBe('refs/heads/main');
    expect(branchRef.object).not.toHaveProperty('url');
    expect(tagRef.qualifiedName).toBe('v1.0.0');
    expect(tagRef.ref).toBe('refs/tags/v1.0.0');
    expect(tagRef.object).not.toHaveProperty('url');
  });

  it('keeps canonical ref coordinates stable when a parsed ref is parsed again', () => {
    const ref = githubRefSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      qualifiedName: 'main',
      object: {type: 'commit', sha: 'commit-sha'}
    });

    expect(githubRefSchema.parse(ref)).toEqual(ref);
    expect(ref.qualifiedName).toBe('main');
    expect(ref.ref).toBe('refs/heads/main');
  });

  it('gives each parsed fixture its own nested default objects', () => {
    const first = githubRepositorySchema.parse({owner: 'test-org', name: 'first'});
    const second = githubRepositorySchema.parse({owner: 'test-org', name: 'second'});

    expect(first.security_and_analysis).not.toBe(second.security_and_analysis);
    expect(first.security_and_analysis.advanced_security).not.toBe(second.security_and_analysis.advanced_security);
    expect(first.permissions).not.toBe(second.permissions);
    expect(first.security_and_analysis.advanced_security.status).toBe('enabled');
  });

  it('uses deterministic commit defaults', () => {
    const first = githubCommitSchema.parse({owner: 'test-org', repo: 'test-repo'});
    const second = githubCommitSchema.parse({owner: 'test-org', repo: 'test-repo'});

    expect(first.sha).toBe('0000000000000000000000000000000000000000');
    expect(second.sha).toBe(first.sha);
    expect(second.commit.author.date).toBe(first.commit.author.date);
    expect(second.commit.committer.date).toBe(first.commit.committer.date);
  });

  it('defaults initialState early entity collections to empty arrays', () => {
    const parsed = parseGithubInitialStore();

    expect(parsed.refs).toEqual([]);
    expect(parsed.commits).toEqual([]);
    expect(parsed.issues).toEqual([]);
    expect(parsed.pullRequests).toEqual([]);
  });

  it('normalizes refs, commits, issues, and pull requests', () => {
    const commit = githubCommitSchema.parse({owner: 'test-org', repo: 'test-repo', sha: 'abc123'});
    const ref = githubRefSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      qualifiedName: 'main',
      object: {sha: 'abc123'}
    });
    const issue = githubIssueSchema.parse({owner: 'test-org', repo: 'test-repo', number: 2, title: 'Bug'});
    const pullRequest = githubPullRequestSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      number: 3,
      title: 'Patch',
      base: {ref: 'main', sha: 'abc123'},
      head: {ref: 'feature/ref-safe', sha: 'def456'}
    });

    expect(commit.commit.tree.sha).toBe('abc123');
    expect(ref.ref).toBe('refs/heads/main');
    expectFieldsAbsent(issue, issueUrlFields);
    expect(pullRequest.base.owner).toBe('test-org');
    expect(pullRequest.issue_number).toBe(3);
    expectFieldsAbsent(pullRequest, pullRequestUrlFields);
  });

  it('clears stale closure timestamps for open issues and pull requests', () => {
    const issue = githubIssueSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      number: 4,
      title: 'Open issue',
      closed_at: '2024-01-01T00:00:00Z'
    });
    const pullRequest = githubPullRequestSchema.parse({
      owner: 'test-org',
      repo: 'test-repo',
      number: 5,
      title: 'Open pull request',
      closed_at: '2024-01-01T00:00:00Z',
      merged_at: '2024-01-02T00:00:00Z',
      base: {ref: 'main', sha: 'abc123'},
      head: {ref: 'feature/open', sha: 'def456'}
    });

    expect(issue.closed_at).toBeNull();
    expect(pullRequest.closed_at).toBeNull();
    expect(pullRequest.merged_at).toBeNull();
  });

  it('rejects pull requests with divergent issue numbers', () => {
    expect(() =>
      githubPullRequestSchema.parse({
        owner: 'test-org',
        repo: 'test-repo',
        number: 6,
        issue_number: 7,
        title: 'Mismatched pull request',
        base: {ref: 'main', sha: 'abc123'},
        head: {ref: 'feature/mismatch', sha: 'def456'}
      })
    ).toThrow('Pull request issue_number 7 must match pull request number 6');
  });
});

describe('initialState blob fields', () => {
  it('stores path-only blobs using a repository-scoped fallback key', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        blobs: [{owner: 'test-org', repo: 'test-repo', path: 'README.md'}]
      }
    });
    const store = requireStoreState(convertInitialStateToStoreState(parsed));

    expect(store.blobs['test-org/test-repo:README.md']).toEqual(
      expect.objectContaining({
        owner: 'test-org',
        repo: 'test-repo',
        path: 'README.md'
      })
    );
    expect(store.blobs['test-org/test-repo:README.md']?.sha).toBeUndefined();
  });

  it('keeps path-only blobs from different repositories distinct', () => {
    const parsed = parseGithubInitialStore({
      storeOverrides: {
        repositories: [
          {owner: 'test-org', name: 'test-repo'},
          {owner: 'test-org', name: 'docs-repo'}
        ],
        branches: [
          {owner: 'test-org', repo: 'test-repo', name: 'main'},
          {owner: 'test-org', repo: 'docs-repo', name: 'main'}
        ],
        blobs: [
          {owner: 'test-org', repo: 'test-repo', path: 'README.md'},
          {owner: 'test-org', repo: 'docs-repo', path: 'README.md'}
        ]
      }
    });
    const store = requireStoreState(convertInitialStateToStoreState(parsed));

    expect(store.blobs['test-org/test-repo:README.md']).toEqual(
      expect.objectContaining({repo: 'test-repo', path: 'README.md'})
    );
    expect(store.blobs['test-org/docs-repo:README.md']).toEqual(
      expect.objectContaining({repo: 'docs-repo', path: 'README.md'})
    );
  });
});

describe('githubOrganizationSchema', () => {
  it('rejects blank logins', () => {
    expect(() => githubOrganizationSchema.parse({login: '   '})).toThrow('login must be a non-empty string');
  });

  it('keeps the store host-agnostic when URL fields are omitted', () => {
    const organization = githubOrganizationSchema.parse({
      login: 'test-org'
    });

    expectFieldsAbsent(organization, [...organizationUrlFields, ...organizationLegacyUserUrlFields]);
  });

  it('preserves caller-supplied organization URL overrides', () => {
    const organization = githubOrganizationSchema.parse({
      login: 'test-org',
      url: 'https://api.example.test/api/v3/orgs/test-org',
      html_url: 'https://example.test/orgs/test-org',
      members_url: 'https://example.test/custom-members{/member}'
    });

    expect(organization.url).toBe('https://api.example.test/api/v3/orgs/test-org');
    expect(organization.html_url).toBe('https://example.test/orgs/test-org');
    expect(organization.members_url).toBe('https://example.test/custom-members{/member}');
  });
});

describe('githubAppInstallationSchema', () => {
  it('rejects blank accounts', () => {
    expect(() => githubAppInstallationSchema.parse({account: '   '})).toThrow();
  });

  it('rejects invalid ISO datetimes', () => {
    expect(() => githubAppInstallationSchema.parse({account: 'test-org', created_at: 'not-a-date'})).toThrow();
    expect(() => githubAppInstallationSchema.parse({account: 'test-org', updated_at: 'not-a-date'})).toThrow();
  });

  it('defaults updated_at no earlier than created_at', () => {
    const installation = githubAppInstallationSchema.parse({account: 'test-org'});

    if (!installation.updated_at) {
      throw new Error('expected updated_at to be defaulted');
    }

    expect(new Date(installation.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(installation.created_at).getTime()
    );
  });

  it('handles future-dated created_at without throwing', () => {
    const futureCreatedAt = new Date(Date.now() + 60_000).toISOString();

    const installation = githubAppInstallationSchema.parse({
      account: 'test-org',
      created_at: futureCreatedAt
    });

    expect(installation.created_at).toBe(futureCreatedAt);
    expect(installation.updated_at).toBeDefined();
  });
});
