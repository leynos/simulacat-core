/**
 * @file Pure eligibility, ordering and pagination query for comments.
 *
 * The read adapter passes a snapshot and page window to this query so clients
 * get stable results even when several updates share a timestamp.
 */
import type {Comment} from './comments.ts';
import {sameDiscussion} from './comment-domain.ts';

/** An adapter-supplied instant in epoch milliseconds alongside its wire row. */
export type TimedComment = {row: Comment; updatedMs: number};

/** Parameters for selecting one page of comments in a discussion. */
export type CommentPageQuery = {
  target: Pick<Comment, 'owner' | 'repo' | 'number'>;
  offset: number;
  limit: number;
  since?: number | undefined;
};

/** A selected page and whether another page follows it. */
export type CommentPage = {rows: Comment[]; hasNext: boolean};

/** Filter, order, and paginate comments without transport concerns.
 * @param comments Source comments.
 * @param query Discussion, time and page selection.
 * @returns Ordered comment page and next-page marker.
 */
export const selectCommentPage = (comments: readonly TimedComment[], query: CommentPageQuery): CommentPage => {
  const rows = comments
    .filter(
      ({row, updatedMs}) => sameDiscussion(row, query.target) && (query.since === undefined || updatedMs > query.since)
    )
    .toSorted((a, b) => a.updatedMs - b.updatedMs || a.row.id - b.row.id);
  const end = query.offset + query.limit;
  return {rows: rows.slice(query.offset, end).map(({row}) => row), hasNext: rows.length > end};
};
