/** @file Checks actor-aware fixture composition and named relationships. */
import {describe, expect, it} from 'bun:test';
import {buildFixtureScenario, FixtureScenarioError, scenarioBranchSha} from '../src/index.ts';

type Composer = Parameters<Parameters<typeof buildFixtureScenario>[0]>[0];
type Owner = ReturnType<Composer['user']>;
type Repository = ReturnType<Composer['repository']>;

/** Checks the structured error contract at the builder boundary. */
function expectFailure(run: () => void, code: string, entity: string) {
  let failure: unknown;
  try {
    run();
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(FixtureScenarioError);
  expect(failure).toMatchObject({code, entity});
}

/** Runs a case against a seeded user and repository. */
function withRepository<Handles>(
  action: (builder: Composer, owner: Owner, repository: Repository) => Handles,
  attributes?: {topics?: string[]}
) {
  return buildFixtureScenario((builder) => {
    const owner = builder.user({login: 'alice'});
    const repository = builder.repository({owner, name: 'widgets', attributes});
    return action(builder, owner, repository);
  });
}

describe('actor-aware fixture scenarios', () => {
  it('connects membership and user and organization repositories', () => {
    const scenario = buildFixtureScenario((builder) => {
      const alice = builder.user({login: 'alice'});
      const acme = builder.organization({login: 'acme', members: [alice]});
      builder.repository({owner: acme, name: 'widgets'});
      builder.repository({owner: alice, name: 'notes'});
    });
    expect(scenario.initialState.users[0]?.organizations).toContain('acme');
    expect(scenario.initialState.repositories.map(({full_name}) => full_name)).toEqual(['acme/widgets', 'alice/notes']);
    expect(scenario.initialState.installations ?? []).toHaveLength(1);
    expect(scenario.initialState.installations?.[0]).toMatchObject({
      account: 'acme',
      created_at: expect.any(String),
      updated_at: expect.any(String)
    });
  });
});

describe('scenario branches and numbering', () => {
  it('seeds the selected default branch, ref, and root commit consistently', () => {
    const scenario = buildFixtureScenario((builder) => {
      const owner = builder.user({login: 'alice'});
      builder.repository({owner, name: 'widgets', defaultBranch: 'trunk'});
    });
    const branch = scenario.initialState.branches[0];
    const commit = scenario.initialState.commits?.[0];
    expect(scenario.initialState.repositories[0]?.default_branch).toBe('trunk');
    expect(branch).toMatchObject({name: 'trunk', commit: {sha: commit?.sha}});
    expect(scenario.initialState.refs?.[0]).toMatchObject({
      ref: 'refs/heads/trunk',
      object: {type: 'commit', sha: commit?.sha}
    });
    expect(commit?.parents).toEqual([]);
  });

  it('links a branch commit to its source and requested author', () => {
    const scenario = withRepository((builder, owner, repository) => ({
      feature: builder.branch({repository, name: 'feature/login', from: repository.defaultBranch, author: owner})
    }));
    const featureSha = scenarioBranchSha({scenario, branch: scenario.handles.feature});
    const commits = scenario.initialState.commits ?? [];
    const commit = commits.find(({sha}) => sha === featureSha);
    expect(commits[0]?.sha).toBeString();
    expect(commit?.parents).toMatchObject([{sha: commits[0]?.sha}]);
    expect(commit?.commit?.author).toMatchObject({name: 'alice', email: 'alice@users.simulacat.test'});
  });

  it('allocates shared issue and pull request numbers and follows explicit gaps', () => {
    const basic = withRepository((builder, owner, repository) => {
      builder.issue({repository, author: owner, title: 'Track work'});
      const feature = builder.branch({repository, name: 'feature'});
      builder.pullRequest({repository, author: owner, title: 'Add work', head: feature});
      builder.issue({repository, author: owner, title: 'First', number: 10});
      builder.issue({repository, author: owner, title: 'Next'});
    });
    expect(basic.initialState.issues?.[0]?.number).toBe(1);
    expect(basic.initialState.pullRequests?.[0]?.number).toBe(2);
    expect(basic.initialState.issues?.[2]?.number).toBe(11);
  });
});

/** Builds the fork and cross-repository pull request used in its regression. */
function forkScenario() {
  return buildFixtureScenario((builder) => {
    const alice = builder.user({login: 'alice'});
    const acme = builder.user({login: 'acme'});
    const parent = builder.repository({owner: alice, name: 'widgets'});
    const fork = builder.repository({owner: acme, name: 'widgets-fork', forkOf: parent});
    const feature = builder.branch({repository: fork, name: 'feature', author: acme});
    builder.pullRequest({repository: parent, author: alice, title: 'Contribute', head: feature});
  });
}

/** Returns the commit for one repository in the fixture input. */
function commitIn(scenario: ReturnType<typeof forkScenario>, owner: string, repo: string) {
  const row = scenario.initialState.commits?.find((commit) => commit.owner === owner && commit.repo === repo);
  if (!row?.sha) throw new Error('Missing fork ancestry');
  return row;
}

describe('fork history', () => {
  it('copies fork history and resolves cross-repository pull request refs', () => {
    const scenario = forkScenario();
    const {initialState} = scenario;
    const forkCommit = commitIn(scenario, 'acme', 'widgets-fork');
    const parentCommit = commitIn(scenario, 'alice', 'widgets');
    const pull = initialState.pullRequests?.[0];
    if (!pull) throw new Error('Missing pull request');
    expect(forkCommit.sha).toBe(parentCommit.sha);
    expect(initialState.commits?.at(-1)?.parents).toMatchObject([{sha: parentCommit.sha}]);
    expect(pull.head).toMatchObject({owner: 'acme', repo: 'widgets-fork', ref: 'feature'});
    expect(pull.base).toMatchObject({owner: 'alice', repo: 'widgets'});
  });
});

describe('tags, attributes and foreign handles', () => {
  it('seeds lightweight tags and blobs at their requested coordinates', () => {
    const scenario = withRepository((builder, _owner, repository) => {
      builder.tag({repository, name: 'v1', target: repository.defaultBranch});
      builder.blob({repository, path: 'README.md', content: '# Widgets'});
    });
    expect(scenario.initialState.refs?.find(({qualifiedName}) => qualifiedName === 'v1')).toMatchObject({
      ref: 'refs/tags/v1',
      object: {type: 'commit'}
    });
    expect(scenario.initialState.blobs[0]).toMatchObject({path: 'README.md', content: '# Widgets'});
  });

  it('applies lifecycle and repository attributes', () => {
    const attributes = {closed_at: '2024-01-02T03:04:05.000Z'};
    const scenario = withRepository(
      (builder, author, repository) => builder.issue({repository, author, title: 'Done', state: 'closed', attributes}),
      {topics: ['fixtures']}
    );
    expect(scenario.initialState.repositories[0]?.topics).toEqual(['fixtures']);
    expect(scenario.initialState.issues?.[0]?.closed_at).toBe('2024-01-02T03:04:05.000Z');
  });
});

it('rejects duplicate coordinates and malformed inputs', () => {
  withRepository((s, author, repository) => {
    const target = repository.defaultBranch;
    expectFailure(() => s.user({login: 'alice'}), 'duplicate', 'user');
    expectFailure(() => s.organization({login: 'ALICE'}), 'duplicate', 'organization');
    expectFailure(() => s.repository({owner: author, name: 'Widgets'}), 'duplicate', 'repository');
    expectFailure(() => s.tag({repository, name: 'main', target}), 'duplicate', 'tag');
    expectFailure(() => s.user({login: '-bad'}), 'invalid-input', 'user');
    expectFailure(() => s.repository({owner: author, name: '..'}), 'invalid-input', 'repository');
    expectFailure(() => s.branch({repository, name: '-bad'}), 'invalid-input', 'branch');
    expectFailure(() => s.tag({repository, name: 'refs/tags/v1', target}), 'invalid-input', 'tag');
    expectFailure(() => s.blob({repository, path: '/abs', content: ''}), 'invalid-input', 'blob');
    expectFailure(() => s.issue({repository, author, title: '  '}), 'invalid-input', 'issue');
  });
});

it('checks shared numbers and branch relationships before committing', () => {
  withRepository((s, author, repository) => {
    const input = {repository, author, title: 'Work'};
    const head = s.branch({repository, name: 'feature'});
    const base = s.repository({owner: author, name: 'other'}).defaultBranch;
    s.issue({...input, number: 1});
    expectFailure(() => s.pullRequest({...input, head, number: 1}), 'invalid-number', 'pullRequest');
    expectFailure(() => s.pullRequest({...input, head: repository.defaultBranch}), 'invalid-relation', 'pullRequest');
    expectFailure(() => s.pullRequest({...input, head, base}), 'invalid-relation', 'pullRequest');
    expectFailure(() => s.branch({repository, name: 'child', from: base}), 'invalid-relation', 'branch');
    for (const number of [0, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648]) {
      expectFailure(() => s.issue({...input, number}), 'invalid-number', 'issue');
    }
  });
});

it('resolves a foreign branch only after its coordinates are seeded', () => {
  const foreign = withRepository((s, _owner, repository) => s.branch({repository, name: 'feature'}));
  withRepository((s, _owner, repository) => {
    const child = {repository, name: 'child', from: foreign.handles};
    expectFailure(() => s.branch(child), 'unknown-reference', 'branch');
    s.branch({repository, name: 'feature'});
    expect(s.branch(child).name).toBe('child');
  });
});

it('rejects calls after lock and thenable results', () => {
  const {handles} = buildFixtureScenario((s) => s);
  expectFailure(() => handles.user({login: 'late'}), 'composition', 'scenario');
  expectFailure(() => buildFixtureScenario(() => Promise.resolve(null)), 'composition', 'scenario');
});

it('rejects unknown members without reserving the organization or consuming IDs', () => {
  const foreign = buildFixtureScenario((builder) => builder.user({login: 'bob'})).handles;
  const compose = (retry: boolean) =>
    buildFixtureScenario((builder) => {
      const alice = builder.user({login: 'alice'});
      if (retry) {
        expectFailure(
          () => builder.organization({login: 'acme', members: [foreign]}),
          'unknown-reference',
          'organization'
        );
      }
      return builder.organization({login: 'acme', members: [alice]});
    });
  expect(compose(true)).toEqual(compose(false));
});

it('rejects a second blob at the same repository path without replacing the first', () => {
  const scenario = withRepository((builder, _owner, repository) => {
    const location = {repository, path: 'README.md'};
    builder.blob({...location, content: 'original'});
    expectFailure(() => builder.blob({...location, content: 'replacement'}), 'duplicate', 'blob');
  });
  expect(scenario.initialState.blobs.map((row) => row.content)).toEqual(['original']);
});
