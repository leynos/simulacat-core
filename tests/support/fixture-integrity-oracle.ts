/** @file Independently checks converted fixture relationships for generated tests. */
import {branchStoreKey, commitStoreKey, refStoreKey, repositoryStoreKey} from '../../src/store/keys.ts';
import type {convertInitialStateToStoreState} from '../../src/store/entities.ts';
import type {FixtureViolation} from '../../src/fixtures/errors.ts';

type Tables = NonNullable<ReturnType<typeof convertInitialStateToStoreState>>;
type Check = (tables: Tables) => FixtureViolation[];

/** Creates the common record used to compare both implementations. */
const violation = (code: FixtureViolation['code'], entity: string): FixtureViolation => ({code, entity, message: ''});

/** Checks a converted store independently of the production integrity rules.
 * @param tables Converted store tables to inspect.
 * @returns One diagnostic per detected relationship failure.
 */
export function fixtureIntegrityOracle(tables: Tables): FixtureViolation[] {
  return checks.flatMap((check) => check(tables));
}

/** Checks case-folded account and repository uniqueness. */
const accounts: Check = (tables) => {
  const identities = [...Object.values(tables.users), ...Object.values(tables.organizations)];
  const seen = new Set<string>();
  const result = identities.flatMap(({login}) => {
    const key = login.toLowerCase();
    if (seen.has(key)) return [violation('duplicate', 'account')];
    seen.add(key);
    return [];
  });
  const repos = new Set<string>();
  for (const repo of Object.values(tables.repositories)) {
    const key = repositoryStoreKey(repo).toLowerCase();
    if (repos.has(key)) result.push(violation('duplicate', 'repository'));
    repos.add(key);
  }
  return result;
};

/** Checks that every user membership names a seeded organization. */
const memberships: Check = (tables) =>
  Object.values(tables.users).flatMap(({organizations}) =>
    organizations.flatMap((login) =>
      Object.hasOwn(tables.organizations, login) ? [] : [violation('unknown-reference', 'user')]
    )
  );

/** Checks each organization's installation identity. */
const installations: Check = (tables) =>
  Object.values(tables.organizations).flatMap((organization) => {
    const rows = Object.values(tables.installations).filter(({account}) => account === organization.login);
    if (rows.length > 1) return [violation('duplicate', 'installation')];
    const [row] = rows;
    return matchesInstallation(row, organization) ? [] : [violation('invalid-relation', 'installation')];
  });

/** Matches an installation's account id and kind to its organization. */
function matchesInstallation(
  row: Tables['installations'][string] | undefined,
  organization: Tables['organizations'][string]
): boolean {
  if (!row) return false;
  if (row.target_id !== organization.id) return false;
  return row.target_type === organization.type;
}

/** Resolves an account through either indexed account table. */
function hasAccount(tables: Tables, login: string): boolean {
  return Object.hasOwn(tables.users, login) || Object.hasOwn(tables.organizations, login);
}

/** Resolves a default branch under its repository key. */
function hasDefaultBranch(tables: Tables, owner: string, repo: string, branch: string): boolean {
  return tables.branches[branchStoreKey({owner, repo, name: branch})] !== undefined;
}

/** Resolves a repository under the production repository key. */
const hasRepository = (tables: Tables, owner: string, repo: string): boolean =>
  tables.repositories[repositoryStoreKey({owner, name: repo})] !== undefined;

/** Checks owner and default-branch references of every repository. */
const repositoryChecks: Check = (tables) =>
  Object.values(tables.repositories).flatMap((row) => [
    ...(hasAccount(tables, row.owner) ? [] : [violation('unknown-reference', 'repository')]),
    ...(hasDefaultBranch(tables, row.owner, row.name, row.default_branch.trim())
      ? []
      : [violation('unknown-reference', 'repository')])
  ]);

/** Matches branch naming and commit fields against its ref. */
function matchingBranchRef(branch: Tables['branches'][string], ref: Tables['refs'][string]): boolean {
  if (ref.ref !== `refs/heads/${branch.name}`) return false;
  if (ref.object.type !== 'commit') return false;
  return ref.object.sha === branch.commit.sha;
}

/** Checks every requirement for one converted branch. */
function oneBranch(tables: Tables, branch: Tables['branches'][string]): FixtureViolation[] {
  const result: FixtureViolation[] = [];
  if (!hasRepository(tables, branch.owner, branch.repo)) result.push(violation('unknown-reference', 'branch'));
  const ref = tables.refs[refStoreKey({owner: branch.owner, repo: branch.repo, qualifiedName: branch.name})];
  if (!ref) result.push(violation('unknown-reference', 'branch'));
  else if (!matchingBranchRef(branch, ref)) result.push(violation('invalid-relation', 'branch'));
  const commit = tables.commits[commitStoreKey({owner: branch.owner, repo: branch.repo, sha: branch.commit.sha})];
  if (!commit) result.push(violation('unknown-reference', 'branch'));
  return result;
}

/** Checks repository, reference and commit relations for all branches. */
const branchChecks: Check = (tables) => Object.values(tables.branches).flatMap((branch) => oneBranch(tables, branch));

/** Checks lightweight tags target commits in their own repository. */
const tagChecks: Check = (tables) =>
  Object.values(tables.refs).flatMap((ref) => {
    if (!ref.ref.startsWith('refs/tags/')) return [];
    if (ref.object.type !== 'commit') return [violation('invalid-relation', 'tag')];
    return tables.commits[commitStoreKey({owner: ref.owner, repo: ref.repo, sha: ref.object.sha})]
      ? []
      : [violation('unknown-reference', 'tag')];
  });

/** Checks that commit parents are present in the same repository. */
const commitChecks: Check = (tables) =>
  Object.values(tables.commits).flatMap((commit) => [
    ...(hasRepository(tables, commit.owner, commit.repo) ? [] : [violation('unknown-reference', 'commit')]),
    ...commit.parents.flatMap(({sha}) =>
      tables.commits[commitStoreKey({owner: commit.owner, repo: commit.repo, sha})]
        ? []
        : [violation('unknown-reference', 'commit')]
    )
  ]);

/** Checks repository and author references on blobs and issues. */
const simpleRows: Check = (tables) => [
  ...Object.values(tables.blobs).flatMap(({owner, repo}) =>
    hasRepository(tables, owner, repo) ? [] : [violation('unknown-reference', 'blob')]
  ),
  ...Object.values(tables.issues).flatMap(({owner, repo, user}) => [
    ...(hasRepository(tables, owner, repo) ? [] : [violation('unknown-reference', 'issue')]),
    ...(Object.hasOwn(tables.users, user.login) ? [] : [violation('unknown-reference', 'issue')])
  ])
];

type Endpoint = Tables['pullRequests'][string]['base'] | Tables['pullRequests'][string]['head'];

/** Checks that an endpoint references its repository's branch and SHA. */
function endpointViolations(tables: Tables, label: string, endpoint: Endpoint): FixtureViolation[] {
  if (!hasRepository(tables, endpoint.owner, endpoint.repo)) return [violation('unknown-reference', label)];
  const ref = tables.refs[refStoreKey({owner: endpoint.owner, repo: endpoint.repo, qualifiedName: endpoint.ref})];
  if (!ref) return [violation('unknown-reference', label)];
  if (ref.ref !== `refs/heads/${endpoint.ref}`) return [violation('invalid-relation', label)];
  if (ref.object.type !== 'commit') return [violation('invalid-relation', label)];
  return ref.object.sha === endpoint.sha ? [] : [violation('invalid-relation', label)];
}

/** Checks one pull request's owner, author and endpoints. */
function onePullRequest(tables: Tables, pr: Tables['pullRequests'][string]): FixtureViolation[] {
  const result: FixtureViolation[] = [];
  if (!hasRepository(tables, pr.owner, pr.repo)) result.push(violation('unknown-reference', 'pull request'));
  if (!Object.hasOwn(tables.users, pr.user.login)) result.push(violation('unknown-reference', 'pull request'));
  if (pr.base.owner !== pr.owner || pr.base.repo !== pr.repo)
    result.push(violation('invalid-relation', 'pull request base'));
  result.push(
    ...endpointViolations(tables, 'pull request base', pr.base),
    ...endpointViolations(tables, 'pull request head', pr.head)
  );
  return result;
}

/** Checks all converted pull requests. */
const pullRequests: Check = (tables) => Object.values(tables.pullRequests).flatMap((pr) => onePullRequest(tables, pr));

/** Checks positive integer range before uniqueness within each repository. */
const numberChecks: Check = (tables) => {
  const used = new Map<string, Set<number>>();
  return [
    ...Object.values(tables.issues).map((row) => ['issue', row] as const),
    ...Object.values(tables.pullRequests).map((row) => ['pull request', row] as const)
  ].flatMap(([entity, row]) => {
    if (!supportedNumber(row.number)) return [violation('invalid-number', entity)];
    const key = repositoryStoreKey({owner: row.owner, name: row.repo});
    const numbers = used.get(key) ?? new Set<number>();
    if (numbers.has(row.number)) return [violation('duplicate', entity)];
    numbers.add(row.number);
    used.set(key, numbers);
    return [];
  });
};

/** Recognizes the positive GraphQL integer range independently. */
function supportedNumber(number: number): boolean {
  if (!Number.isInteger(number)) return false;
  return number >= 1 && number <= 2_147_483_647;
}

const checks: readonly Check[] = [
  accounts,
  memberships,
  installations,
  repositoryChecks,
  branchChecks,
  tagChecks,
  commitChecks,
  simpleRows,
  pullRequests,
  numberChecks
];
