/** @file Plans deterministic issue and pull request rows. */
import {allocateRepositoryNumber} from './numbering.ts';
import {advance, type ScenarioState, timestampOf} from './state.ts';
import {findBranch, findRepository, hasOwner, reject, type PlanResult} from './plan-accounts.ts';
import {handle, type BranchHandle, type IssueHandle, type PullRequestHandle} from './handles.ts';
import type {ParsedIssueInput, ParsedPullRequestInput} from './inputs.ts';

/**
 * Adds an issue after validating its repository, author and shared number.
 * @param state Current input-shaped scenario state.
 * @param input Validated issue request with actor handles.
 * @returns A new state and issue handle, or a structured rejection.
 */
export function planIssue(state: ScenarioState, input: ParsedIssueInput): PlanResult<IssueHandle> {
  const {repository, author} = input;
  if (!findRepository(state, repository)) return reject('issue', 'unknown-reference', 'Seed the repository first.');
  if (!hasOwner(state, author)) return reject('issue', 'unknown-reference', 'Seed the author first.');

  const allocation = allocateRepositoryNumber({
    repository: {owner: repository.owner, repo: repository.name},
    tables: state.tables,
    requested: input.number
  });
  if (allocation.tag === 'error') return reject('issue', 'invalid-number', allocation.reason);

  const issue = issueRow(state, input, allocation.value);
  return {
    ok: true,
    state: advance(state, {issues: [issue]}),
    handle: handle('issue', {owner: repository.owner, repo: repository.name, number: allocation.value})
  };
}

/** Supplies deterministic defaults for the issue schema input. */
function issueRow(state: ScenarioState, input: ParsedIssueInput, number: number) {
  const created_at = timestampOf(state.policy);
  const status = input.state ?? 'open';
  const attributes = input.attributes ?? {};
  return {
    owner: input.repository.owner,
    repo: input.repository.name,
    id: state.policy.nextIssueId,
    number,
    state: status,
    title: input.title,
    body: input.body ?? '',
    user: {login: input.author.login},
    created_at,
    updated_at: created_at,
    closed_at: status === 'closed' ? (attributes.closed_at ?? created_at) : null
  };
}

/**
 * Adds a pull request whose base and head refer to already seeded branches.
 * @param state Current input-shaped scenario state.
 * @param input Validated pull request request with actor and branch handles.
 * @returns A new state and pull request handle, or a structured rejection.
 */
export function planPullRequest(state: ScenarioState, input: ParsedPullRequestInput): PlanResult<PullRequestHandle> {
  const {repository} = input;
  if (!findRepository(state, repository) || !hasOwner(state, input.author)) {
    return reject('pullRequest', 'unknown-reference', 'Seed the repository and author first.');
  }

  const allocation = allocateRepositoryNumber({
    repository: {owner: repository.owner, repo: repository.name},
    tables: state.tables,
    requested: input.number
  });
  if (allocation.tag === 'error') return reject('pullRequest', 'invalid-number', allocation.reason);
  const resolved = resolvePullRequestBranches(state, input);
  if (!resolved.ok) return resolved;

  const pullRequest = pullRequestRow(state, input, allocation.value, resolved);
  return {
    ok: true,
    state: advance(state, {pullRequests: [pullRequest]}),
    handle: handle('pullRequest', {owner: repository.owner, repo: repository.name, number: allocation.value})
  };
}

type PullRequestRefs = {
  base: {owner: string; repo: string; ref: string; sha: string};
  head: {owner: string; repo: string; ref: string; sha: string};
};

/** Supplies deterministic defaults for the pull request schema input. */
function pullRequestRow(state: ScenarioState, input: ParsedPullRequestInput, number: number, refs: PullRequestRefs) {
  const created_at = timestampOf(state.policy);
  const status = input.state ?? 'open';
  const attributes = input.attributes ?? {};
  return {
    owner: input.repository.owner,
    repo: input.repository.name,
    id: state.policy.nextPullRequestId,
    number,
    title: input.title,
    state: status,
    body: input.body ?? '',
    draft: input.draft ?? false,
    mergeable: attributes.mergeable ?? null,
    user: {login: input.author.login},
    base: refs.base,
    head: refs.head,
    created_at,
    updated_at: created_at,
    ...pullRequestLifecycle(status, attributes, created_at)
  };
}

/** Supplies lifecycle dates consistently with the pull request state. */
function pullRequestLifecycle(
  state: 'open' | 'closed' | 'merged',
  attributes: NonNullable<ParsedPullRequestInput['attributes']>,
  timestamp: string
) {
  return {
    closed_at: state === 'open' ? null : (attributes.closed_at ?? timestamp),
    merged_at: state === 'merged' ? (attributes.merged_at ?? timestamp) : null
  };
}

/** Resolves the repository and branch rows needed for pull request refs. */
function resolvePullRequestBranches(state: ScenarioState, input: ParsedPullRequestInput) {
  const {repository} = input;
  const base = input.base ?? repository.defaultBranch;
  if (!sameRepository(repository, base)) {
    return reject('pullRequest', 'invalid-relation', 'The base branch must belong to the pull request repository.');
  }
  if (sameBranch(base, input.head)) {
    return reject('pullRequest', 'invalid-relation', 'The pull request head and base must be different branches.');
  }
  const baseRef = branchReference(state, base);
  const headRef = branchReference(state, input.head);
  if (!baseRef || !headRef) return reject('pullRequest', 'unknown-reference', 'Seed both pull request branches first.');
  return {
    ok: true as const,
    base: baseRef,
    head: headRef
  };
}

/** Resolves a branch only when its referenced commit is present in that repository. */
function branchReference(state: ScenarioState, branch: BranchHandle): PullRequestRefs['base'] | undefined {
  const row = findBranch(state, branch);
  const sha = row?.commit?.sha;
  if (!sha) return undefined;
  const repositoryExists = state.tables.repositories.some(
    (repository) => repository.owner === branch.owner && repository.name === branch.repo
  );
  if (!repositoryExists) return undefined;
  const commitExists = state.tables.commits.some(
    (commit) => commit.owner === branch.owner && commit.repo === branch.repo && commit.sha === sha
  );
  if (!commitExists) return undefined;
  return {owner: branch.owner, repo: branch.repo, ref: branch.name, sha};
}

/** Checks whether the requested branch coordinates are identical. */
const sameBranch = (left: BranchHandle, right: BranchHandle): boolean =>
  left.owner === right.owner && left.repo === right.repo && left.name === right.name;

/** Compares a branch's repository coordinates with the requested base. */
const sameRepository = (repository: ParsedPullRequestInput['repository'], branch: BranchHandle): boolean =>
  branch.owner === repository.owner && branch.repo === repository.name;
