/** @file GraphQL projection and Relay slicing of repository activity. */
import type {ExtendedSimulationStore} from '../store/index.ts';
import {historyCommits} from '../store/activity-query.ts';
import type {DataSchemas, ToGraphqlDispatcher} from './to-graphql-types.ts';
import {applyRelayPagination, type PageArgs} from './relay.ts';

export type ActivityArgs = PageArgs & {orderBy?: {field: string; direction: string}};
export type HistoryArgs = PageArgs & {since?: string; until?: string; path?: string};

/** Reject malformed transport timestamps before reading store state. */
const parseHistoryBound = (value: string | undefined, name: 'since' | 'until'): number | undefined => {
  if (value === undefined) return undefined;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) throw new Error(`Invalid ${name} timestamp`);
  return parsed;
};

/** Project the common activity identity and label connection from the REST fixture.
 * @param store Store containing the separately seeded user projection.
 * @param item Stored issue or pull request.
 * @param toGraphql Request-bound entity converter.
 * @returns Fields shared by both node types.
 */
export function activityFields(
  store: ExtendedSimulationStore,
  item: DataSchemas['Issue'] | DataSchemas['PullRequest'],
  toGraphql: ToGraphqlDispatcher
) {
  const user = store.schema.users
    .selectTableAsList(store.store.getState())
    .find(({login}) => login === item.user.login);
  return {
    databaseId: item.id,
    // The schema permits a missing actor, but every returned User must satisfy
    // Actor's non-null URL and resource path fields.
    author: user ? toGraphql(store, 'User', user) : null,
    labels: (args: PageArgs) => applyRelayPagination(item.labels ?? [], args)
  };
}

/** Filter the reachable graph before assigning cursors, including both time bounds.
 * @param store Repository-scoped parent lookup source.
 * @param tip Starting commit.
 * @param args History filters and page bounds.
 * @param project Converter for the selected page.
 * @returns A Relay page of reachable commits.
 */
export function commitHistory<T>(
  store: ExtendedSimulationStore,
  tip: DataSchemas['Commit'],
  args: HistoryArgs,
  project: (commit: DataSchemas['Commit']) => T
) {
  const filters = {
    since: parseHistoryBound(args.since, 'since'),
    until: parseHistoryBound(args.until, 'until'),
    path: args.path
  };
  const state = store.store.getState();
  const matches = historyCommits(
    tip,
    (sha) => store.selectors.getCommit(state, {owner: tip.owner, repo: tip.repo, sha}),
    filters
  );
  return applyRelayPagination(matches, args, project);
}
