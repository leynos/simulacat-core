/**
 * @file Shared route coordinates and projection for comment HTTP adapters.
 *
 * Query and write handlers use these helpers to interpret Express route
 * segments against the same domain queries and configured URL origins.
 */
import type {Request} from 'express';
import type {BaseUrls} from '../http/request-url.ts';
import type {commentOperations} from '../store/comment-operations.ts';
import type {Comment, CommentKind} from '../store/comments.ts';
import {projectComment} from './comment-projection.ts';

/** Dependencies shared by one comment route request. */
export type ReadContext = {
  queries: ReturnType<ReturnType<typeof commentOperations>['queries']>;
  canonicalOwnership: boolean;
  urls: BaseUrls;
  kind: CommentKind;
  route: string;
};

/** Parse one positive, safe decimal path segment.
 * @param value A named route segment.
 * @returns A positive safe integer, or undefined for an invalid segment.
 */
export const num = (value: string): number | undefined => {
  if (!/^[1-9]\d*$/.test(value)) return;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

/** Return route coordinates after Express has matched named segments.
 * @param request The matched Express request.
 * @returns Repository coordinates with a validated number when present.
 */
export const discussion = (request: Request) => {
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo, number} = request.params as {owner: string; repo: string; number: string};
  return {owner, repo, number: num(number)};
};

/** Validate a numbered route target without making a store mutation.
 * @param context Request-local domain queries.
 * @param request The matched Express request.
 * @returns Whether the numbered target exists.
 */
export const validTarget = (context: ReadContext, request: Request): boolean => {
  const target = discussion(request);
  return target.number !== undefined && context.queries.hasTarget({...target, number: target.number});
};

/** Project a comment using current repository ownership.
 * @param context Request-local domain queries and URL origins.
 * @param item The selected comment.
 * @returns A GitHub-shaped comment response.
 */
export const project = (context: ReadContext, item: Comment) =>
  projectComment(item, context.kind, {
    urls: context.urls,
    canonicalOwnership: context.canonicalOwnership,
    isPullRequest: context.queries.isPullRequest(item)
  });
