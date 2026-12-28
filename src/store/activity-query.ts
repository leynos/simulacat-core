/** @file Pure repository activity ordering and reachable commit history queries. */
import type {GitHubCommit} from './entities.ts';

export type ActivityOrder = {orderBy?: {field: string; direction: string}};
export type CommitHistoryFilter = {since?: number | undefined; until?: number | undefined; path?: string | undefined};

/** Put malformed timestamps after valid ones in either direction. */
const compareTimes = (left: string, right: string, sign: number): number => {
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  if (Number.isNaN(leftTime)) return Number.isNaN(rightTime) ? 0 : 1;
  if (Number.isNaN(rightTime)) return -1;
  return sign * (leftTime - rightTime);
};

/** Sort UPDATED_AT before a caller applies pagination, preserving ties and input.
 * @param items Repository activity items in fixture order.
 * @param orderBy Optional field and direction from the caller.
 * @returns A sorted copy for UPDATED_AT, or the original list otherwise.
 */
export function orderActivity<T extends {updated_at: string}>(items: T[], {orderBy}: ActivityOrder): T[] {
  if (orderBy?.field !== 'UPDATED_AT') return items;
  const sign = orderBy.direction === 'DESC' ? -1 : 1;
  return items.toSorted((left, right) => compareTimes(left.updated_at, right.updated_at, sign));
}

/** Match a complete file or directory segment, so docs excludes docs-old. */
const touchesPath = (node: GitHubCommit, path: string | undefined): boolean => {
  if (!path) return true;
  return node.files?.some(({filename}) => filename === path || filename.startsWith(`${path}/`)) ?? false;
};

/** Keep invalid committer dates only when no time bound was requested. */
const isWithinTimeBounds = (timestamp: number, filters: CommitHistoryFilter, since: number, until: number): boolean => {
  if (Number.isNaN(timestamp)) return filters.since === undefined && filters.until === undefined;
  return timestamp >= since && timestamp <= until;
};

/** Traverse only parents resolved by the caller's repository-scoped lookup. */
const reachableCommits = (tip: GitHubCommit, findParent: (sha: string) => GitHubCommit | undefined): GitHubCommit[] => {
  const seen = new Map<string, GitHubCommit>();
  const pending = [tip];
  for (const node of pending) {
    if (seen.has(node.sha)) continue;
    seen.set(node.sha, node);
    for (const {sha} of node.parents) {
      const parent = findParent(sha);
      if (parent) pending.push(parent);
    }
  }
  return [...seen.values()];
};

/** Read reachable commits once, then filter and order before GraphQL slices them.
 * @param tip Starting commit.
 * @param findParent Repository-scoped lookup for one parent SHA.
 * @param filters Inclusive time bounds and an exact file or directory path.
 * @returns Matching commits, newest first, with malformed commit times last.
 */
export function historyCommits(
  tip: GitHubCommit,
  findParent: (sha: string) => GitHubCommit | undefined,
  filters: CommitHistoryFilter
): GitHubCommit[] {
  const since = filters.since ?? -Infinity;
  const until = filters.until ?? Infinity;
  const path = filters.path?.replace(/\/+$/, '');
  const matches = reachableCommits(tip, findParent).filter((node) => {
    const timestamp = Date.parse(node.commit.committer.date);
    return isWithinTimeBounds(timestamp, filters, since, until) && touchesPath(node, path);
  });
  return matches.toSorted((left, right) => compareTimes(left.commit.committer.date, right.commit.committer.date, -1));
}
