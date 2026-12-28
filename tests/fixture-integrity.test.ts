/** @file Checks referential integrity on the converted fixture tables. */
import {describe, expect, it} from 'bun:test';
import {fixtureIntegrityOracle} from './support/fixture-integrity-oracle.ts';
import {findStoreIntegrityViolations} from '../src/fixtures/integrity.ts';
import {convertInitialStateToStoreState, githubInitialStoreSchema} from '../src/store/entities.ts';
import {githubRepositorySchema} from '../src/store/entities/repository.ts';
import {branchStoreKey, refStoreKey} from '../src/store/keys.ts';

const rootSha = 'a'.repeat(40);

/** Builds a fully linked store, including the repository's organization installation. */
function validTables(branch = 'main') {
  const parsed = githubInitialStoreSchema.parse({
    users: [{id: 1, login: 'alice', organizations: ['acme']}],
    organizations: [{id: 2, login: 'acme'}],
    installations: [
      {
        id: 20,
        account: 'acme',
        target_id: 2,
        target_type: 'Organization',
        created_at: '2024-01-01T00:00:00.000Z',
        updated_at: '2024-01-01T00:00:00.000Z'
      }
    ],
    repositories: [{owner: 'acme', name: 'widgets', default_branch: branch}],
    branches: [{owner: 'acme', repo: 'widgets', name: branch, commit: {sha: rootSha}}],
    blobs: [{owner: 'acme', repo: 'widgets', path: 'README.md', sha: rootSha}],
    refs: ['main', 'v1'].map((qualifiedName) => ({
      owner: 'acme',
      repo: 'widgets',
      qualifiedName,
      ref: qualifiedName === 'main' ? 'refs/heads/main' : 'refs/tags/v1',
      object: {type: 'commit', sha: rootSha}
    })),
    commits: [{owner: 'acme', repo: 'widgets', sha: rootSha, parents: []}],
    issues: [{owner: 'acme', repo: 'widgets', number: 1, title: 'Track work', user: {login: 'alice'}}],
    pullRequests: [
      {
        owner: 'acme',
        repo: 'widgets',
        number: 2,
        title: 'Add a feature',
        user: {login: 'alice'},
        base: {ref: 'main', sha: rootSha},
        head: {ref: 'main', sha: rootSha}
      }
    ]
  });
  const tables = convertInitialStateToStoreState(parsed);
  if (!tables) throw new Error('Expected parsed fixture state to convert');
  return tables;
}

/** Selects the sole seeded row before introducing a broken link. */
function onlyRow<T>(table: Record<string, T>): T {
  const rows = Object.values(table);
  if (rows.length !== 1 || !rows[0]) throw new Error('Expected one seeded row');
  return rows[0];
}

describe('fixture store integrity', () => {
  it('resolves padded repository defaults against the normalized branch key', () => {
    const tables = validTables(' main ');
    expect(Object.values(tables.repositories)[0]?.default_branch).toBe(' main ');
    expect(fixtureIntegrityOracle(tables)).toEqual([]);
    expect(findStoreIntegrityViolations(tables)).toEqual([]);
  });

  it.each(['', '   '])('preserves the raw repository default %j', (default_branch) => {
    const seed = githubRepositorySchema.parse({owner: 'acme', name: 'widgets', default_branch});
    expect(seed.default_branch).toBe(default_branch);
  });

  it('accepts a valid converted state with branch, tag, issue, and pull request links', () => {
    expect(findStoreIntegrityViolations(validTables())).toEqual([]);
  });

  it.each(['missing-user', 'constructor', 'toString'])('rejects unseeded author %s', (login) => {
    const tables = validTables();
    onlyRow(tables.issues).user.login = login;
    expect(findStoreIntegrityViolations(tables).map(({code}) => code)).toContain('unknown-reference');
  });

  it('detects accounts and repositories that differ only by case', () => {
    const tables = validTables();
    const user = onlyRow(tables.users);
    const repository = onlyRow(tables.repositories);
    for (const login of ['Alice', 'Acme']) tables.users[login] = {...user, login};
    tables.repositories['acme/Widgets'] = {...repository, name: 'Widgets'};
    const duplicates = findStoreIntegrityViolations(tables).flatMap(({code, entity}) =>
      code === 'duplicate' ? [entity] : []
    );
    expect(duplicates.toSorted()).toEqual(['account', 'account', 'repository']);
  });
});

describe('fixture numbering integrity', () => {
  it('reports a duplicate issue and pull request number in one repository', () => {
    const tables = validTables();
    onlyRow(tables.pullRequests).number = 1;
    expect(findStoreIntegrityViolations(tables).map(({code}) => code)).toContain('duplicate');
  });

  it('reports non-integral and out-of-range issue numbers', () => {
    for (const number of [0, 1.5, 2_147_483_648, Number.NaN, Number.POSITIVE_INFINITY]) {
      const tables = validTables();
      onlyRow(tables.issues).number = number;

      expect(findStoreIntegrityViolations(tables).map(({code}) => code)).toContain('invalid-number');
    }
  });
});

describe('fixture Git integrity', () => {
  it('reports blobs outside seeded repositories', () => {
    const tables = validTables();
    onlyRow(tables.blobs).repo = 'ghost';
    expect(findStoreIntegrityViolations(tables)).toMatchObject([{entity: 'blob', code: 'unknown-reference'}]);
  });

  it('reports a pull request SHA that disagrees with its base ref', () => {
    const tables = validTables();
    onlyRow(tables.pullRequests).base.sha = 'c'.repeat(40);
    expect(findStoreIntegrityViolations(tables).map(({code}) => code)).toContain('invalid-relation');
  });

  it('reports a tag that points at an unseeded commit', () => {
    const tables = validTables();
    const tag = tables.refs[refStoreKey({owner: 'acme', repo: 'widgets', qualifiedName: 'v1'})];
    if (!tag) throw new Error('Expected the seeded tag');
    tag.object.sha = 'c'.repeat(40);

    expect(findStoreIntegrityViolations(tables).map(({code}) => code)).toContain('unknown-reference');
  });

  it('reports a branch ref whose name is not its branch name', () => {
    const tables = validTables();
    const ref = tables.refs[refStoreKey({owner: 'acme', repo: 'widgets', qualifiedName: 'main'})];
    if (!ref) throw new Error('Expected the default branch ref');
    ref.ref = 'refs/heads/renamed';

    expect(findStoreIntegrityViolations(tables).map(({code}) => code)).toContain('invalid-relation');
  });

  it('reports a missing commit parent', () => {
    const tables = validTables();
    onlyRow(tables.commits).parents = [{sha: 'c'.repeat(40)}];
    expect(findStoreIntegrityViolations(tables).map(({code}) => code)).toContain('unknown-reference');
  });

  it('reports a repository without its declared default branch', () => {
    const tables = validTables();
    delete tables.branches[branchStoreKey(onlyRow(tables.branches))];

    expect(findStoreIntegrityViolations(tables).map(({code}) => code)).toContain('unknown-reference');
  });
});
