/**
 * @file Translate comment GET routes into read-only domain queries.
 *
 * The REST registration layer passes a request-local query context. These
 * handlers own pagination and response projection, with no write capability.
 */
import type {Request, Response} from 'express';
import {z} from 'zod';
import {recordRoute} from '../middleware/request-observation.ts';
import {commentTimestamp} from '../store/comments.ts';
import {discussion, num, project, validTarget, type ReadContext} from './comment-route-context.ts';

/** Send a GitHub-shaped error response. */
const error = (response: Response, status: number, message: string) => response.status(status).json({message});

/** List a page selected by the domain query.
 * @param context Request-local domain queries and URL origins.
 * @param request The matched Express request.
 * @param response The Express response.
 * @returns The populated response.
 */
export function listComment(context: ReadContext, request: Request, response: Response) {
  recordRoute(response, context.route);
  if (!validTarget(context, request)) return error(response, 404, 'Not Found');
  const parsed = z
    .object({
      page: z.coerce.number().int().positive().default(1),
      per_page: z.coerce.number().int().min(1).max(100).default(30),
      since: commentTimestamp.transform(Date.parse).optional()
    })
    .safeParse(request.query);
  if (!parsed.success) return error(response, 400, 'Bad Request');
  const target = discussion(request);
  // SAFETY: validTarget has already checked this same path segment.
  const number = target.number as number;
  const selected = context.queries.page({
    target: {...target, number},
    offset: (parsed.data.page - 1) * parsed.data.per_page,
    limit: parsed.data.per_page,
    since: parsed.data.since
  });
  if (selected.hasNext) {
    const next = new URL(request.originalUrl, context.urls.webBaseUrl);
    next.searchParams.set('page', String(parsed.data.page + 1));
    next.searchParams.set('per_page', String(parsed.data.per_page));
    response.setHeader('Link', `<${next.toString()}>; rel="next"`);
  }
  return response.status(200).json(selected.rows.map((item) => project(context, item)));
}

/** Look up one comment inside an existing repository.
 * @param context Request-local domain queries and URL origins.
 * @param request The matched Express request.
 * @param response The Express response.
 * @returns The populated response.
 */
export function singleComment(context: ReadContext, request: Request, response: Response) {
  recordRoute(response, context.route);
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo, id} = request.params as {owner: string; repo: string; id: string};
  const item = context.queries.single(owner, repo, num(id));
  return item ? response.status(200).json(project(context, item)) : error(response, 404, 'Not Found');
}
