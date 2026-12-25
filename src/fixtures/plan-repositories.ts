/** @file Plans repositories with deterministic roots and fork ancestry. */
import {handle, type OwnerHandle, type RepositoryHandle} from './handles.ts';
import type {ParsedRepositoryInput} from './inputs.ts';
import {findBranch, findRepository, hasOwner, reject, type PlanResult} from './plan-accounts.ts';
import {advance, fixtureSha, type ScenarioState, timestampOf} from './state.ts';

const DEFAULT_TOPICS = ['octocat', 'boilerplate', 'tauri', 'api'];

/** Adds a repository and its default branch as one state transition.
 * @param state Current tables.
 * @param input Validated repository coordinates and options.
 * @returns A complete change or a diagnostic.
 * @example planRepository(state, input)
 */
export function planRepository(state: ScenarioState, input: ParsedRepositoryInput): PlanResult<RepositoryHandle> {
  const {owner, name, forkOf} = input;
  const identityFailure = repositoryIdentityFailure(state, owner, name);
  if (identityFailure) return identityFailure;
  const defaultBranch = input.defaultBranch ?? forkOf?.defaultBranch.name ?? 'main';
  const branchHandle = handle('branch', {owner: owner.login, repo: name, name: defaultBranch});
  const createdAt = timestampOf(state.policy);
  const root = forkOf
    ? copyRoot(state, forkOf, owner.login, name)
    : rootCommit(owner, name, fixtureSha(['commit', owner.login, name, defaultBranch]), createdAt);
  if (!root?.sha) return reject('repository', 'unknown-reference', 'Seed the fork source first.');
  const rootSha = root.sha;
  const branch = {owner: owner.login, repo: name, name: defaultBranch, commit: {sha: rootSha}, protected: false};
  const ref = {
    owner: owner.login,
    repo: name,
    qualifiedName: defaultBranch,
    ref: `refs/heads/${defaultBranch}`,
    object: {type: 'commit' as const, sha: rootSha}
  };
  const repository = repositoryRow(state, input, defaultBranch, createdAt);
  return {
    ok: true,
    state: advance(state, {repositories: [repository], branches: [branch], refs: [ref], commits: [root]}),
    handle: handle('repository', {owner: owner.login, name, defaultBranch: branchHandle})
  };
}

/** Checks seeded ownership and case-insensitive repository uniqueness. */
function repositoryIdentityFailure(state: ScenarioState, owner: OwnerHandle, name: string) {
  if (!hasOwner(state, owner)) return reject('repository', 'unknown-reference', 'Seed the owner first.');
  return state.tables.repositories.some(
    (row) => row.owner === owner.login && row.name.toLowerCase() === name.toLowerCase()
  )
    ? reject('repository', 'duplicate', `Repository "${owner.login}/${name}" already exists.`)
    : undefined;
}

/** Supplies schema inputs whose omitted defaults would use Faker or counters. */
function repositoryRow(state: ScenarioState, input: ParsedRepositoryInput, defaultBranch: string, timestamp: string) {
  const {owner, name, forkOf, visibility = 'public', attributes = {}} = input;
  const {
    forks_count: forks = 9001,
    stargazers_count: stargazers = 9001,
    watchers_count: watchers = 9001,
    open_issues_count: open_issues = 9001
  } = attributes;
  return {
    ...attributes,
    forks,
    stargazers,
    watchers,
    open_issues,
    topics: attributes.topics ?? [...DEFAULT_TOPICS],
    id: state.policy.nextRepositoryId,
    owner: owner.login,
    name,
    full_name: `${owner.login}/${name}`,
    default_branch: defaultBranch,
    visibility,
    private: visibility === 'private',
    fork: forkOf !== undefined,
    created_at: timestamp,
    updated_at: timestamp,
    pushed_at: timestamp
  };
}

/** The default tip is always a root because no operation advances a branch. */
function copyRoot(state: ScenarioState, fork: RepositoryHandle, owner: string, repo: string) {
  if (!findRepository(state, fork)) return;
  const tip = findBranch(state, fork.defaultBranch);
  const tipSha = tip?.commit?.sha;
  if (!tipSha) return;
  const root = state.tables.commits.find(
    (row) => row.owner === fork.owner && row.repo === fork.name && row.sha === tipSha
  );
  if (root) return {...root, owner, repo};
}

/** Creates the root commit for a repository without an upstream. */
function rootCommit(owner: OwnerHandle, repo: string, sha: string, date: string) {
  const identity = {name: 'Simulacat Author', email: 'simulacat@example.test', date};
  return {
    owner: owner.login,
    repo,
    sha,
    commit: {message: 'Initial commit', author: identity, committer: identity, tree: {sha}, parents: []},
    parents: []
  };
}
