/** @file Plans deterministic branches, lightweight tags and blobs. */
import {githubCommitSchema} from '../store/entities/commit.ts';
import {handle, type BlobHandle, type BranchHandle, type RepositoryHandle, type TagHandle} from './handles.ts';
import type {ParsedBlobInput, ParsedBranchInput, ParsedTagInput} from './inputs.ts';
import {findBranch, findRepository, reject, type PlanResult} from './plan-accounts.ts';
import {advance, fixtureSha, type ScenarioState, timestampOf} from './state.ts';

/** Adds a branch, ref and commit together after resolving its parent branch.
 * @param state Current tables.
 * @param input Validated branch coordinates and options.
 * @returns A complete change or a diagnostic.
 * @example planBranch(state, input)
 */
export function planBranch(state: ScenarioState, input: ParsedBranchInput): PlanResult<BranchHandle> {
  const {repository, name} = input;
  const context = branchContext(state, input);
  if (!context.ok) return context;
  const {parentSha} = context;
  const user = state.tables.users.find((row) => row.login === input.author?.login);
  if (input.author && !user) return reject('branch', 'unknown-reference', 'Seed the author first.');

  const created_at = timestampOf(state.policy);
  const sha = fixtureSha(['commit', repository.owner, repository.name, name]);
  const identity = commitIdentity(user, created_at);
  const parents = [{sha: parentSha}];
  const location = gitLocation(repository);
  const branch = {...location, name, commit: {sha}, protected: input.protected ?? false};
  const ref = {
    ...location,
    qualifiedName: name,
    ref: `refs/heads/${name}`,
    object: {type: 'commit' as const, sha}
  };
  const commit = {
    ...location,
    sha,
    commit: {message: input.message ?? 'Seeded commit', author: identity, committer: identity, tree: {sha}, parents},
    parents
  };
  if (!githubCommitSchema.safeParse(commit).success)
    return reject('branch', 'invalid-input', 'The derived commit must have a valid Git identity.');
  return {
    ok: true,
    state: advance(state, {branches: [branch], refs: [ref], commits: [commit]}),
    handle: handle('branch', {...location, name})
  };
}

/** Resolves the repository, source tip and optional seeded commit author. */
function branchContext(state: ScenarioState, input: ParsedBranchInput) {
  const {repository, name} = input;
  if (!findRepository(state, repository)) return reject('branch', 'unknown-reference', 'Seed the repository first.');
  if (nameUsed(state, repository, name))
    return reject('branch', 'duplicate', `Branch or tag "${name}" already exists.`);
  const from = input.from ?? repository.defaultBranch;
  if (!sameRepository(repository, from))
    return reject('branch', 'invalid-relation', 'The source branch must belong here.');
  const parentSha = branchTip(state, from);
  if (!parentSha) return reject('branch', 'unknown-reference', 'Seed the source branch first.');
  return {ok: true as const, parentSha};
}

/** Adds a lightweight tag ref to the commit at an existing branch tip.
 * @param state Current tables.
 * @param input Validated tag coordinates and options.
 * @returns A complete change or a diagnostic.
 * @example planTag(state, input)
 */
export function planTag(state: ScenarioState, input: ParsedTagInput): PlanResult<TagHandle> {
  const {repository, name, target} = input;
  if (!findRepository(state, repository)) return reject('tag', 'unknown-reference', 'Seed the repository first.');
  if (!sameRepository(repository, target))
    return reject('tag', 'invalid-relation', 'The target branch must belong to this repository.');
  if (nameUsed(state, repository, name)) {
    return reject('tag', 'duplicate', `Branch or tag "${name}" already exists.`);
  }
  const targetSha = branchTip(state, target);
  if (!targetSha) return reject('tag', 'unknown-reference', 'Seed the target branch first.');
  const ref = {
    ...gitLocation(repository),
    qualifiedName: name,
    ref: `refs/tags/${name}`,
    object: {type: 'commit' as const, sha: targetSha}
  };
  return {
    ok: true,
    state: advance(state, {refs: [ref]}),
    handle: handle('tag', {...gitLocation(repository), name})
  };
}

/** Adds a content-bearing blob under a unique repository path.
 * @param state Current tables.
 * @param input Validated blob coordinates and options.
 * @returns A complete change or a diagnostic.
 * @example planBlob(state, input)
 */
export function planBlob(state: ScenarioState, input: ParsedBlobInput): PlanResult<BlobHandle> {
  const {repository, path, content, encoding = 'string'} = input;
  if (!findRepository(state, repository)) return reject('blob', 'unknown-reference', 'Seed the repository first.');
  const location = {...gitLocation(repository), path};
  const exists = state.tables.blobs.some((row) => sameRepository(repository, row) && row.path === path);
  if (exists) return reject('blob', 'duplicate', `Blob "${path}" already exists.`);
  const sha = fixtureSha(['blob', repository.owner, repository.name, path]);
  const blob = {...location, sha, content, encoding};
  return {
    ok: true,
    state: advance(state, {blobs: [blob]}),
    handle: handle('blob', location)
  };
}

/** Maps a repository handle to the common Git row coordinates. */
function gitLocation(repository: RepositoryHandle) {
  return {owner: repository.owner, repo: repository.name};
}

/** Checks branch and tag names in their shared, case-sensitive repository namespace. */
function nameUsed(state: ScenarioState, repository: RepositoryHandle, name: string) {
  return (
    state.tables.branches.some((row) => sameRepository(repository, row) && row.name === name) ||
    state.tables.refs.some((row) => sameRepository(repository, row) && row.qualifiedName === name)
  );
}

/** Compares repository coordinates without consulting handle identity. */
function sameRepository(repository: RepositoryHandle, branch: Pick<BranchHandle, 'owner' | 'repo'>) {
  return branch.owner === repository.owner && branch.repo === repository.name;
}

/**
 * Resolves the tip of a seeded branch without requiring a commit row.
 * @param state Current tables.
 * @param branch Branch coordinates.
 * @returns The tip SHA, if present.
 * @example branchTip(state, main)
 */
export function branchTip(state: ScenarioState, branch: BranchHandle) {
  return findBranch(state, branch)?.commit?.sha;
}

/** Uses the Git identity of a seeded author or the fixed fixture identity. */
function commitIdentity(user: ScenarioState['tables']['users'][number] | undefined, date: string) {
  return user
    ? {name: user.name ?? user.login, email: user.email ?? `${user.login}@users.simulacat.test`, date}
    : {name: 'Simulacat Author', email: 'simulacat@example.test', date};
}
