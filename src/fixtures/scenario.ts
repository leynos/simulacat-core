/** @file Composes typed fixture changes and validates their effective store before publication. */
import {z} from 'zod';
import {convertInitialStateToStoreState, githubInitialStoreSchema, type GitHubInitialStore} from '../store/entities.ts';
import {FixtureScenarioError, schemaFailure, type FixtureViolation} from './errors.ts';
import type * as Handles from './handles.ts';
import type * as Inputs from './inputs.ts';
import {
  userInput,
  organizationInput,
  repositoryInput,
  branchInput,
  tagInput,
  blobInput,
  issueInput,
  pullRequestInput
} from './inputs.ts';
import {findStoreIntegrityViolations} from './integrity.ts';
import {planUser, planOrganization, type PlanResult} from './plan-accounts.ts';
import {planIssue, planPullRequest} from './plan-collaboration.ts';
import {planBranch, planBlob, planTag} from './plan-git.ts';
import {planRepository} from './plan-repositories.ts';
import {initialState, type ScenarioState} from './state.ts';

/** Recognizes asynchronous results without invoking user-supplied callbacks. */
function isThenable<T>(value: T) {
  // Boxing preserves object and function identity across realms and prototypes.
  const candidate = new Object(value);
  return candidate === value && 'then' in candidate && z.function().safeParse(candidate.then).success;
}
const optionsSchema = z.strictObject({epoch: z.iso.datetime().optional()});
/** Optional ISO clock origin for deterministic rows. */
export type FixtureScenarioOptions = Readonly<z.input<typeof optionsSchema>>;
/** Frozen seed data paired with the callback result. */
export type FixtureScenario<H> = Readonly<{
  /** Input rows ready for simulation. */
  initialState: GitHubInitialStore;
  /** Value returned by the composition callback. */
  handles: H;
}>;
/** Operations available during the synchronous build callback. */
export type FixtureScenarioComposer = Readonly<{
  /** Seeds a user with an explicit login. */
  user(input: Inputs.ScenarioUserInput): Handles.UserHandle;
  /** Adds memberships and a matching installation. */
  organization(input: Inputs.ScenarioOrganizationInput): Handles.OrganizationHandle;
  /** Seeds a repository with its default branch and root commit. */
  repository(input: Inputs.ScenarioRepositoryInput): Handles.RepositoryHandle;
  /** Creates a branch and child commit from a seeded tip. */
  branch(input: Inputs.ScenarioBranchInput): Handles.BranchHandle;
  /** Points a lightweight tag at a seeded branch. */
  tag(input: Inputs.ScenarioTagInput): Handles.TagHandle;
  /** Adds content at a repository-relative path. */
  blob(input: Inputs.ScenarioBlobInput): Handles.BlobHandle;
  /** Allocates a number for an authored issue. */
  issue(input: Inputs.ScenarioIssueInput): Handles.IssueHandle;
  /** Connects two branches and allocates a shared number. */
  pullRequest(input: Inputs.ScenarioPullRequestInput): Handles.PullRequestHandle;
}>;

/** Throws all collected diagnostics, retaining the first as the public failure. */
function fail(violations: readonly FixtureViolation[]): never {
  const [first, ...rest] = violations;
  throw new FixtureScenarioError(
    first ?? {entity: 'scenario', code: 'composition', message: 'Empty planner diagnostic.'},
    rest
  );
}

/** Owns the sole state reference for this invocation. */
type Transaction = {state: ScenarioState; locked: boolean};

/** Distinguishes allocation errors from malformed fixture attributes. */
function inputFailureCode(error: z.ZodError) {
  return error.issues.some((issue) => issue.path[0] === 'number') ? 'invalid-number' : 'invalid-input';
}

/** Validates and plans before publishing any rows or advancing policy counters. */
function operation<S extends z.ZodType, H>(
  transaction: Transaction,
  entity: string,
  schema: S,
  plan: (state: ScenarioState, input: z.output<S>) => PlanResult<H>
) {
  return (input: z.input<S>): H => {
    if (transaction.locked)
      throw new FixtureScenarioError({entity: 'scenario', code: 'composition', message: 'The composer is closed.'});
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      const code = inputFailureCode(parsed.error);
      throw schemaFailure({entity, code, error: parsed.error});
    }
    const result = plan(transaction.state, parsed.data);
    if (!result.ok) return fail(result.violations);
    transaction.state = result.state;
    return result.handle;
  };
}

/** Binds every operation to the same transaction and validation path. */
function composer(tx: Transaction): FixtureScenarioComposer {
  return Object.freeze({
    user: operation(tx, 'user', userInput, planUser),
    organization: operation(tx, 'organization', organizationInput, planOrganization),
    repository: operation(tx, 'repository', repositoryInput, planRepository),
    branch: operation(tx, 'branch', branchInput, planBranch),
    tag: operation(tx, 'tag', tagInput, planTag),
    blob: operation(tx, 'blob', blobInput, planBlob),
    issue: operation(tx, 'issue', issueInput, planIssue),
    pullRequest: operation(tx, 'pullRequest', pullRequestInput, planPullRequest)
  });
}

/** Freezes only data produced by schemas and planners, never the callback result. */
function freezeRows<T extends object>(value: T) {
  for (const child of Object.values(value)) {
    if (child instanceof Object) freezeRows(child);
  }
  Object.freeze(value);
}

/** Returns the original input shape after checking a separately parsed representation. */
function checkedState(state: ScenarioState): GitHubInitialStore {
  const rows = state.tables;
  const input = {
    users: [...rows.users],
    organizations: [...rows.organizations],
    installations: [...rows.installations],
    repositories: [...rows.repositories],
    branches: [...rows.branches],
    refs: [...rows.refs],
    commits: [...rows.commits],
    blobs: [...rows.blobs],
    issues: [...rows.issues],
    pullRequests: [...rows.pullRequests]
  };
  const parsed = githubInitialStoreSchema.safeParse(input);
  if (!parsed.success) throw schemaFailure({entity: 'scenario', code: 'schema', error: parsed.error});
  const tables = convertInitialStateToStoreState(parsed.data);
  if (!tables) throw new FixtureScenarioError({entity: 'scenario', code: 'schema', message: 'No converted tables.'});
  const violations = findStoreIntegrityViolations(tables);
  if (violations.length > 0) fail(violations);
  freezeRows(input);
  return input;
}

/**
 * Builds deterministic seed data in a synchronous, isolated callback.
 * @param compose Creates handles in dependency order.
 * @param options Optional logical clock origin.
 * @returns Validated seed data and the callback result.
 * @throws {FixtureScenarioError} If composition or validation fails.
 * @example buildFixtureScenario(s => s.user({login:'alice'}))
 */
export function buildFixtureScenario<H>(
  compose: (scenario: FixtureScenarioComposer) => H,
  options: FixtureScenarioOptions = {}
): FixtureScenario<H> {
  const parsed = optionsSchema.safeParse(options);
  if (!parsed.success) throw schemaFailure({entity: 'scenario', code: 'invalid-input', error: parsed.error});
  const tx = {state: initialState(parsed.data.epoch), locked: false};
  const handles = invoke(tx, compose);
  return Object.freeze({initialState: checkedState(tx.state), handles});
}

/**
 * Finds a branch tip by coordinates without putting mutable facts on handles.
 * @param lookup Scenario and branch handle.
 * @returns The seeded commit SHA.
 * @throws {FixtureScenarioError} If the branch is absent.
 * @example scenarioBranchSha({scenario,branch:scenario.handles.main})
 */
export function scenarioBranchSha<H>(lookup: {scenario: FixtureScenario<H>; branch: Handles.BranchHandle}): string {
  const {scenario, branch} = lookup;
  const row = scenario.initialState.branches.find(
    (item) => item.owner === branch.owner && item.repo === branch.repo && item.name === branch.name
  );
  if (!row?.commit?.sha)
    throw new FixtureScenarioError({entity: 'branch', code: 'unknown-reference', message: 'Branch is not seeded.'});
  return row.commit.sha;
}

/** Locks the composer on every exit path, including exceptions. */
function invoke<H>(tx: Transaction, compose: (scenario: FixtureScenarioComposer) => H): H {
  try {
    const handles = compose(composer(tx));
    // Inspecting a then getter can run caller code after composition.
    tx.locked = true;
    checkResult(handles);
    return handles;
  } catch (error) {
    if (error instanceof FixtureScenarioError) throw error;
    throw new FixtureScenarioError({entity: 'scenario', code: 'composition', message: 'Fixture callback failed.'}, [], {
      cause: error
    });
  } finally {
    tx.locked = true;
  }
}

/** Prevents asynchronous work escaping the synchronous composition boundary. */
function checkResult<H>(handles: H) {
  if (isThenable(handles)) {
    // A resumed callback may reject when it reaches the locked composer.
    try {
      // The native method accepts promises from any realm without invoking a custom then.
      void Promise.prototype.then.call(handles, undefined, () => null);
    } catch {
      // A non-Promise thenable has no native rejection to observe.
    }
    throw new FixtureScenarioError({
      entity: 'scenario',
      code: 'composition',
      message: 'The fixture callback must be synchronous.'
    });
  }
}
