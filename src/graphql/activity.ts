/** @file Repository activity projection and traversal for GraphQL connections. */
import type {ExtendedSimulationStore} from '../store/index.ts';
import type {DataSchemas} from './to-graphql-types.ts';
import {applyRelayPagination, type PageArgs} from './relay.ts';

export type ActivityArgs = PageArgs & {orderBy?: {field: string; direction: string}};
export type HistoryArgs = PageArgs & {since?: string; until?: string; path?: string};

/** Preserve store order on ties, and never reorder the shared repository index.
 * @param items Repository-scoped seeds.
 * @param orderBy Requested field and direction.
 * @returns Items ordered before cursor slicing.
 */
export function orderActivity<T extends {updated_at: string}>(items: T[], {orderBy}: ActivityArgs): T[] {
  if (orderBy?.field !== 'UPDATED_AT') return items;
  const sign = orderBy.direction === 'DESC' ? -1 : 1;
  return items.toSorted((a, b) => sign * (Date.parse(a.updated_at) - Date.parse(b.updated_at)));
}

/** Project the common activity identity and label connection from the REST fixture.
 * @param item Stored issue or pull request.
 * @returns Fields shared by both node types.
 */
export function activityFields(item: DataSchemas['Issue'] | DataSchemas['PullRequest']) {
  return {
    databaseId: item.id,
    author: {__typename: 'User' as const, login: item.user.login},
    labels: (args: PageArgs) => applyRelayPagination(item.labels ?? [], args)
  };
}

type Commit = DataSchemas['Commit'];

/** Visit each reachable SHA once, even with shared merge parents or a cyclic seed. */
function ancestors(store: ExtendedSimulationStore, tip: Commit): Commit[] {
  const state = store.store.getState();
  const seen = new Map<string, Commit>();
  const pending = [tip];
  for (const node of pending) {
    if (seen.has(node.sha)) continue;
    seen.set(node.sha, node);
    for (const {sha} of node.parents) {
      const parent = store.selectors.getCommit(state, {owner: tip.owner, repo: tip.repo, sha});
      if (parent) pending.push(parent);
    }
  }
  return [...seen.values()];
}

/** Compare commits by committer time regardless of their UTC offset. */
const timestamp = (node: Commit) => Date.parse(node.commit.committer.date);

/** Match a complete file or directory segment, so docs excludes docs-old. */
function touchesPath(node: Commit, path: string | undefined): boolean {
  if (!path) return true;
  return node.files?.some(({filename}) => filename === path || filename.startsWith(`${path}/`)) ?? false;
}

/** Parse the fixed query bounds once for the entire reachable graph. */
function historyFilter(args: HistoryArgs) {
  const path = args.path?.replace(/\/+$/, '');
  const since = args.since ? Date.parse(args.since) : -Infinity;
  const until = args.until ? Date.parse(args.until) : Infinity;

  return (node: Commit) => {
    const date = timestamp(node);
    return date >= since && date <= until && touchesPath(node, path);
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
  tip: Commit,
  args: HistoryArgs,
  project: (commit: Commit) => T
) {
  const include = historyFilter(args);
  const matches = ancestors(store, tip).filter((node) => include(node));
  matches.sort((a, b) => timestamp(b) - timestamp(a));
  return applyRelayPagination(matches, args, project);
}
