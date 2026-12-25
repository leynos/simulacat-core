/** @file Generates bounded fixture composition programs for model tests. */
import fc from 'fast-check';
import {
  buildFixtureScenario,
  FixtureScenarioError,
  type BranchHandle,
  type BlobHandle,
  type FixtureScenarioComposer,
  type IssueHandle,
  type OrganizationHandle,
  type OwnerHandle,
  type PullRequestHandle,
  type RepositoryHandle,
  type TagHandle,
  type UserHandle
} from '../../src/index.ts';

const kinds = ['user', 'organization', 'repository', 'branch', 'tag', 'blob', 'issue', 'pullRequest'] as const;
const selectors = fc.record({
  ownerIndex: fc.nat(40),
  repositoryIndex: fc.nat(40),
  branchIndex: fc.nat(40),
  userIndex: fc.nat(40),
  fork: fc.boolean()
});

/** Index selectors used to refer only to handles created earlier. */
export type ScenarioCall = {
  ownerIndex: number;
  repositoryIndex: number;
  branchIndex: number;
  userIndex: number;
  fork: boolean;
  kind: (typeof kinds)[number];
};

/** Programs contain each entity kind and no more than twenty generated calls. */
export const scenarioCalls: fc.Arbitrary<ScenarioCall[]> = fc
  .array(selectors, {minLength: 8, maxLength: 20})
  .map((seeds) => seeds.map((seed, index) => ({...seed, kind: kinds[index % kinds.length] ?? 'user'})));

type Context = {
  scenario: FixtureScenarioComposer;
  users: UserHandle[];
  organizations: OrganizationHandle[];
  owners: OwnerHandle[];
  repositories: RepositoryHandle[];
  branches: BranchHandle[];
  tags: TagHandle[];
  blobs: BlobHandle[];
  issues: IssueHandle[];
  pullRequests: PullRequestHandle[];
};

/**
 * Builds one model scenario from generated, index-based composer calls.
 *
 * @param calls Generated calls containing prior-handle list indices.
 * @param includeFailures Whether to insert caught failures before generated calls.
 * @returns A validated deterministic scenario and all created handles.
 * @throws {Error} If a reference is missing or composition fails.
 * @example runScenario(fc.sample(scenarioCalls, 1)[0] ?? [])
 */
export function runScenario(calls: readonly ScenarioCall[], includeFailures = false) {
  return buildFixtureScenario((scenario) => {
    const context = createContext(scenario);
    if (includeFailures) exerciseFailures(context);
    for (const [index, call] of calls.entries()) applyCall(context, call, index);
    return handleLists(context);
  });
}

/** Seeds accounts, an organization-owned repository and a user-owned fork. */
function createContext(scenario: FixtureScenarioComposer): Context {
  const alice = scenario.user({login: 'alice'});
  const acme = scenario.organization({login: 'acme', members: [alice]});
  const team = scenario.repository({owner: acme, name: 'widgets'});
  const fork = scenario.repository({owner: alice, name: 'personal', forkOf: team});
  const crossOwner = scenario.pullRequest({
    repository: team,
    author: alice,
    title: 'Cross-owner change',
    head: fork.defaultBranch
  });
  return {
    scenario,
    users: [alice],
    organizations: [acme],
    owners: [alice, acme],
    repositories: [team, fork],
    branches: [team.defaultBranch, fork.defaultBranch],
    tags: [],
    blobs: [],
    issues: [],
    pullRequests: [crossOwner]
  };
}

/** Catches all requested failure classes before later valid operations continue. */
function exerciseFailures(context: Context): void {
  const {scenario, users, repositories} = context;
  const alice = select(users, 0);
  const team = select(repositories, 0);
  expectFailure(() => scenario.user({login: 'alice'}), 'duplicate', 'user');
  expectFailure(
    () => scenario.issue({repository: team, author: alice, title: 'Reused number', number: 1}),
    'invalid-number',
    'issue'
  );
  const extra = {login: 'invalid-input', unexpected: true};
  expectFailure(() => scenario.user(extra), 'invalid-input', 'user');
  expectFailure(
    () => scenario.repository({owner: {...alice, login: 'unknown'}, name: 'orphan'}),
    'unknown-reference',
    'repository'
  );
  expectFailure(
    () => scenario.pullRequest({repository: team, author: alice, title: 'Same branch', head: team.defaultBranch}),
    'invalid-relation',
    'pullRequest'
  );
}

/** Chooses only earlier handles, keeping references valid as fast-check shrinks indices. */
function applyCall(context: Context, call: ScenarioCall, index: number) {
  const {
    scenario: s,
    users,
    organizations,
    owners,
    repositories,
    branches,
    tags,
    blobs,
    issues,
    pullRequests
  } = context;
  const author = select(users, call.userIndex);
  const repository = select(repositories, call.repositoryIndex);
  const targets = branches.filter((branch) => branch.owner === repository.owner && branch.repo === repository.name);
  const heads = branches.filter((branch) => branch !== repository.defaultBranch);
  const operations: Record<ScenarioCall['kind'], () => void> = {
    user: () => {
      const user = s.user({login: `user-${index}`});
      users.push(user);
      owners.push(user);
    },
    organization: () => {
      const org = s.organization({login: `org-${index}`, members: [author]});
      organizations.push(org);
      owners.push(org);
    },
    repository: () => {
      const owner = select(owners, call.ownerIndex);
      const forkOf = call.fork ? select(repositories, call.branchIndex) : undefined;
      const created = s.repository({owner, name: `repository-${index}`, forkOf});
      repositories.push(created);
      branches.push(created.defaultBranch);
    },
    branch: () => branches.push(s.branch({repository, name: `feature-${index}`, author})),
    tag: () => tags.push(s.tag({repository, name: `v${index}`, target: select(targets, call.branchIndex)})),
    blob: () => blobs.push(s.blob({repository, path: `files/${index}.txt`, content: `fixture-${index}`})),
    issue: () => issues.push(s.issue({repository, author, title: `Issue ${index}`})),
    pullRequest: () => {
      const head = select(heads, call.branchIndex);
      pullRequests.push(s.pullRequest({repository, author, title: `Change ${index}`, head}));
    }
  };
  operations[call.kind]();
}

/** Returns the result handle arrays without exposing private context. */
function handleLists(context: Context) {
  const {users, organizations, repositories, branches, tags, blobs, issues, pullRequests} = context;
  return {users, organizations, repositories, branches, tags, blobs, issues, pullRequests};
}

/** Selects an earlier handle and fails if a generated reference is invalid. */
function select<Item>(items: readonly Item[], index: number): Item {
  const item = items[index % items.length];
  if (item === undefined) throw new Error('Generated scenario has no earlier handle to reference.');
  return item;
}

/** Runs an expected failing call and checks its stable error classification. */
function expectFailure(operation: () => void, code: string, entity: string): void {
  let failure: unknown;
  try {
    operation();
  } catch (error) {
    failure = error;
  }
  if (!(failure instanceof FixtureScenarioError)) throw new Error(`Expected ${entity}/${code} to be rejected.`);
  if (failure.code !== code || failure.entity !== entity) {
    throw new Error(`Expected ${entity}/${code}, received ${failure.entity}/${failure.code}.`);
  }
}
