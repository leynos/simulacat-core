/** @file Resolves seeded coordinates and plans account changes without mutating earlier rows. */
import type {FixtureViolation} from './errors.ts';
import {
  handle,
  type BranchHandle,
  type OrganizationHandle,
  type OwnerHandle,
  type RepositoryHandle,
  type UserHandle
} from './handles.ts';
import type {ParsedOrganizationInput, ParsedUserInput} from './inputs.ts';
import {advance, type ScenarioState, timestampOf} from './state.ts';

export type PlanResult<H> =
  | {ok: true; state: ScenarioState; handle: H}
  | {ok: false; violations: readonly FixtureViolation[]};

/**
 * Rejects a proposed change without returning any new state.
 * @param entity Composer operation.
 * @param code Failure category.
 * @param message Explanation for the caller.
 * @returns One diagnostic for the failed plan.
 * @example reject('user', 'duplicate', 'Login already seeded')
 */
export function reject(entity: string, code: FixtureViolation['code'], message: string) {
  return {ok: false, violations: [{entity, code, message}]} as const;
}

/**
 * Resolves a login in the requested account namespace.
 * @param state Current tables.
 * @param owner User or organization coordinates.
 * @returns Whether the exact spelling and kind exist.
 * @example hasOwner(state, alice)
 */
export function hasOwner(state: ScenarioState, owner: OwnerHandle) {
  const rows = owner.kind === 'user' ? state.tables.users : state.tables.organizations;
  return rows.some((row) => row.login === owner.login);
}

/**
 * Looks up a repository including its nested default branch.
 * @param state Current tables.
 * @param repo Repository coordinates.
 * @returns The matching input row if seeded.
 * @example findRepository(state, widgets)
 */
export function findRepository(state: ScenarioState, repo: RepositoryHandle) {
  const branch = repo.defaultBranch;
  if (branch.owner !== repo.owner || branch.repo !== repo.name) return;
  return state.tables.repositories.find(
    (row) => row.owner === repo.owner && row.name === repo.name && row.default_branch === branch.name
  );
}

/**
 * Resolves an exact Git branch name within one repository.
 * @param state Current tables.
 * @param branch Branch coordinates.
 * @returns The matching input row if seeded.
 * @example findBranch(state, main)
 */
export function findBranch(state: ScenarioState, branch: BranchHandle) {
  return state.tables.branches.find(
    (row) => row.owner === branch.owner && row.repo === branch.repo && row.name === branch.name
  );
}

/** Checks both kinds before conversion can overwrite a duplicate key. */
function occupied(state: ScenarioState, login: string) {
  return [...state.tables.users, ...state.tables.organizations].some(
    (row) => row.login.toLowerCase() === login.toLowerCase()
  );
}

/**
 * Plans a deterministic user row.
 * @param state Current tables.
 * @param input Validated user.
 * @returns A new state and user handle or a duplicate diagnostic.
 * @example planUser(state, {login:'alice'})
 */
export function planUser(state: ScenarioState, input: ParsedUserInput): PlanResult<UserHandle> {
  const {login, name, attributes} = input;
  if (occupied(state, login)) return reject('user', 'duplicate', `Login ${login} already exists.`);
  const user = {
    login,
    name: name ?? login,
    ...attributes,
    id: state.policy.nextAccountId,
    email: input.email ?? `${login}@users.simulacat.test`,
    created_at: timestampOf(state.policy),
    organizations: []
  };
  return {ok: true, state: advance(state, {users: [user]}), handle: handle('user', {login})};
}

/**
 * Adds an organization, installation and memberships in a single transition.
 * @param state Current tables.
 * @param input Validated organization.
 * @returns A complete change or a diagnostic.
 * @example planOrganization(state, {login:'acme'})
 */
export function planOrganization(state: ScenarioState, input: ParsedOrganizationInput): PlanResult<OrganizationHandle> {
  const {login, name, members = [], attributes} = input;
  if (occupied(state, login)) return reject('organization', 'duplicate', `Login ${login} already exists.`);
  if (members.some((member) => !hasOwner(state, member)))
    return reject('organization', 'unknown-reference', 'Seed all members first.');
  const id = state.policy.nextAccountId;
  const created_at = timestampOf(state.policy);
  const organization = {
    login,
    id,
    name: name ?? login,
    ...attributes,
    email: `${login}@orgs.simulacat.test`,
    created_at
  };
  const installation = {
    id: state.policy.nextInstallationId,
    account: login,
    target_id: id,
    target_type: 'Organization' as const,
    created_at,
    updated_at: created_at
  };
  const names = new Set(members.map((member) => member.login));
  const users = state.tables.users.map((user) =>
    names.has(user.login) ? {...user, organizations: [...user.organizations, login]} : user
  );
  const next = advance(
    {...state, tables: {...state.tables, users}},
    {organizations: [organization], installations: [installation]}
  );
  return {ok: true, state: next, handle: handle('organization', {login})};
}
