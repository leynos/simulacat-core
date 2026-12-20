/** @file Immutable input-shaped tables and deterministic fixture policy state. */

import {createHash} from 'node:crypto';
import type {GitHubInitialStore} from '../store/entities.ts';

type InputRows<Table extends keyof GitHubInitialStore> =
  NonNullable<GitHubInitialStore[Table]> extends readonly (infer Row)[] ? readonly Row[] : never;

/** The ten input-shaped entity arrays accepted by the aggregate store schema. */
export type ScenarioTables = Readonly<{
  [Table in keyof GitHubInitialStore]-?: InputRows<Table>;
}>;

/** Explicit deterministic values carried between pure fixture planners. */
export type PolicyState = Readonly<{
  epochMs: number;
  tick: number;
  nextAccountId: number;
  nextRepositoryId: number;
  nextIssueId: number;
  nextPullRequestId: number;
  nextInstallationId: number;
}>;

/** Input-shaped entity tables together with their deterministic policy state. */
export type ScenarioState = Readonly<{
  tables: ScenarioTables;
  policy: PolicyState;
}>;

type ScenarioTableChanges = {
  readonly [Table in keyof ScenarioTables]?: ScenarioTables[Table] | undefined;
};

type IdentifierRow = Readonly<{id?: number | undefined}>;

const DEFAULT_EPOCH = '2024-01-01T00:00:00.000Z';

/**
 * Creates empty input-shaped tables and policy counters at the requested epoch.
 *
 * @param epoch ISO date-time used as logical clock origin.
 * @returns A fresh scenario state with all identifiers starting at one.
 * @example
 * ```ts
 * const state = initialState('2024-01-01T00:00:00.000Z');
 * timestampOf(state.policy); // '2024-01-01T00:00:00.000Z'
 * ```
 */
export const initialState = (epoch: string = DEFAULT_EPOCH): ScenarioState => ({
  tables: {
    users: [],
    installations: [],
    organizations: [],
    repositories: [],
    branches: [],
    blobs: [],
    refs: [],
    commits: [],
    issues: [],
    pullRequests: []
  },
  policy: {
    epochMs: Date.parse(epoch),
    tick: 0,
    nextAccountId: 1,
    nextRepositoryId: 1,
    nextIssueId: 1,
    nextPullRequestId: 1,
    nextInstallationId: 1
  }
});

/**
 * Hashes a JSON string array to preserve field boundaries and lone surrogates.
 *
 * @param coordinates Coordinate parts that identify one fixture entity.
 * @returns A deterministic lowercase SHA-1 hex digest.
 * @example
 * ```ts
 * fixtureSha(['acme', 'widgets']); // a stable 40-character digest
 * ```
 */
export const fixtureSha = (coordinates: readonly string[]): string => {
  return createHash('sha1').update(JSON.stringify(coordinates)).digest('hex');
};

/** Returns a new array containing existing rows followed by the additions. */
const appendRows = <Row>(existing: readonly Row[], added: readonly Row[] | undefined): readonly Row[] => [
  ...existing,
  ...(added ?? [])
];

/** Keeps the sequence above every explicit identifier already present. */
const nextIdentifier = (current: number, rows: readonly IdentifierRow[]): number => {
  let next = current;

  for (const row of rows) {
    if (row.id !== undefined) {
      next = Math.max(next, row.id + 1);
    }
  }

  return next;
};

/**
 * Appends supplied rows and advances the logical clock and identifier counters.
 *
 * @param state Current state, which is not mutated.
 * @param changes Rows to append to their corresponding tables.
 * @returns A new state with copied table arrays and updated policy values.
 * @example
 * ```ts
 * const next = advance(initialState(), {users: [{login: 'alice', organizations: []}]});
 * next.policy.tick; // 1
 * ```
 */
export const advance = (state: ScenarioState, changes: ScenarioTableChanges): ScenarioState => {
  const tables: ScenarioTables = {
    users: appendRows(state.tables.users, changes.users),
    installations: appendRows(state.tables.installations, changes.installations),
    organizations: appendRows(state.tables.organizations, changes.organizations),
    repositories: appendRows(state.tables.repositories, changes.repositories),
    branches: appendRows(state.tables.branches, changes.branches),
    blobs: appendRows(state.tables.blobs, changes.blobs),
    refs: appendRows(state.tables.refs, changes.refs),
    commits: appendRows(state.tables.commits, changes.commits),
    issues: appendRows(state.tables.issues, changes.issues),
    pullRequests: appendRows(state.tables.pullRequests, changes.pullRequests)
  };

  return {
    tables,
    policy: {
      ...state.policy,
      tick: state.policy.tick + 1,
      nextAccountId: nextIdentifier(state.policy.nextAccountId, [...tables.users, ...tables.organizations]),
      nextRepositoryId: nextIdentifier(state.policy.nextRepositoryId, tables.repositories),
      nextIssueId: nextIdentifier(state.policy.nextIssueId, tables.issues),
      nextPullRequestId: nextIdentifier(state.policy.nextPullRequestId, tables.pullRequests),
      nextInstallationId: nextIdentifier(state.policy.nextInstallationId, tables.installations)
    }
  };
};

/**
 * Returns the logical clock value for the current policy tick.
 *
 * @param policy Current epoch and logical tick.
 * @returns The timestamp `tick` seconds after the epoch in ISO format.
 * @throws {RangeError} If the policy produces a timestamp outside the Date range.
 * @example
 * ```ts
 * timestampOf({epochMs: Date.parse('2024-01-01T00:00:00.000Z'), tick: 1});
 * // '2024-01-01T00:00:01.000Z'
 * ```
 */
export const timestampOf = (policy: Pick<PolicyState, 'epochMs' | 'tick'>): string =>
  new Date(policy.epochMs + policy.tick * 1000).toISOString();
