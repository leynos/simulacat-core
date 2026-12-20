/** @file Pure eligibility, ordering and pagination query for comments. */
import type {Comment} from './comments.ts';
import {sameDiscussion} from './comment-domain.ts';

/** Parameters for selecting one page of comments in a discussion. */
export type CommentPageQuery = {
  target: Pick<Comment, 'owner' | 'repo' | 'number'>;
  page: number;
  perPage: number;
  since?: string | undefined;
};

/** A selected page and whether another page follows it. */
export type CommentPage = {rows: Comment[]; hasNext: boolean};

/** Filter, order, and paginate comments without transport concerns.
 * @param comments Source comments.
 * @param query Discussion, time and page selection.
 * @returns Ordered comment page and next-page marker.
 */
export const selectCommentPage = (comments: readonly Comment[], query: CommentPageQuery): CommentPage => {
  const rows = comments
    .filter(
      (item) =>
        sameDiscussion(item, query.target) && (!query.since || Date.parse(item.updatedAt) > Date.parse(query.since))
    )
    .toSorted((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt) || a.id - b.id);
  const start = (query.page - 1) * query.perPage;
  return {rows: rows.slice(start, start + query.perPage), hasNext: rows.length > start + query.perPage};
};
