/** @file Express routes translating GitHub comment requests to domain operations. */
import type {Request, Response, Router} from 'express';
import {z} from 'zod';
import type {WriteOutcome} from '../http/comment-metrics.ts';
import {commentRoutes} from '../http/comment-routes.ts';
import {buildBaseUrls, type BaseUrls} from '../http/request-url.ts';
import {resolveActorContext} from '../store/actors.ts';
import {commentOperations} from '../store/comment-operations.ts';
import {commitComment} from './comment-write.ts';
import {commentTimestamp, type Comment, type CommentKind} from '../store/comments.ts';
import {recordRoute} from '../middleware/request-observation.ts';
import {validateBearerUsers} from '../middleware/bearer-resolver.ts';
import {readCommentModel} from '../store/comment-model.ts';
import type {ExtendedSimulationStore} from '../store/index.ts';
import {createFaultSelector} from './comment-faults.ts';
import {projectComment} from './comment-projection.ts';
import type {ParsedCommentsOptions} from './comment-options.ts';
export {commentsSchema, type CommentsOptions} from './comment-options.ts';
export type {RequestObservation} from '../http/comment-routes.ts';

/** Send a GitHub-shaped error response. */
const error = (response: Response, status: number, message: string) => response.status(status).json({message});
/** Parse one positive, safe decimal path segment. */
const num = (value: string): number | undefined => {
  if (!/^[1-9]\d*$/.test(value)) return;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};
/** Return route coordinates after Express has matched named segments. */
const discussion = (request: Request) => {
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo, number} = request.params as {owner: string; repo: string; number: string};
  return {owner, repo, number: num(number)};
};
/** Injected write clock, captured when the listener is registered. */
type WriteClock = () => string;
/** Dependencies shared by comment route handlers. */
type ReadContext = {
  queries: ReturnType<ReturnType<typeof commentOperations>['queries']>;
  canonicalOwnership: boolean;
  urls: BaseUrls;
  kind: CommentKind;
  route: string;
};
type RouteContext = ReadContext & {
  store: ExtendedSimulationStore;
  writes: Parameters<typeof commitComment>[0];
  writeClock: WriteClock;
  recordOutcome: (outcome: WriteOutcome) => void;
};

/** Project a comment using current repository ownership. */
const project = (context: ReadContext, item: Comment) => {
  return projectComment(item, context.kind, {
    urls: context.urls,
    canonicalOwnership: context.canonicalOwnership,
    isPullRequest: context.queries.isPullRequest(item)
  });
};

/** Validate a numbered route target without making a store mutation. */
const validTarget = (context: ReadContext, request: Request): boolean => {
  const target = discussion(request);
  return (
    target.number !== undefined &&
    context.queries.hasTarget({
      ...target,
      number: target.number
    })
  );
};

/** List a page selected by the domain query. */
function listComment(context: ReadContext, request: Request, response: Response) {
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

/** Look up one comment inside an existing repository. */
function singleComment(context: ReadContext, request: Request, response: Response) {
  recordRoute(response, context.route);
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo, id} = request.params as {owner: string; repo: string; id: string};
  const item = context.queries.single(owner, repo, num(id));
  return item ? response.status(200).json(project(context, item)) : error(response, 404, 'Not Found');
}

/** Resolve a request actor to a seeded user without changing the store. */
const actorUser = (store: ExtendedSimulationStore, request: Request) => {
  if (!request.simulacatActor) return;
  const resolved = resolveActorContext(store, request.simulacatActor);
  return resolved.kind === 'authenticated' ? resolved.user : undefined;
};

/** Validate the requested reply root and return its top-level ID. */
const requestedRoot = (context: RouteContext, request: Request): number | false | undefined => {
  if (context.kind === 'issue') return undefined;
  const target = discussion(request);
  // SAFETY: Express supplies the root segment for the registered reply route.
  const root = num((request.params as {root: string}).root);
  if (target.number === undefined || root === undefined) return false;
  return context.queries.root({...target, number: target.number}, root) ?? false;
};

/** Translate a validated write request, including one-shot fault controls. */
async function writeComment(context: RouteContext, request: Request, response: Response) {
  recordRoute(response, context.route);
  if (!validTarget(context, request)) return error(response, 404, 'Not Found');
  const user = actorUser(context.store, request);
  if (!user) return error(response, 401, 'Authentication required');
  const parsed = z.object({body: z.string().min(1)}).safeParse(request.body);
  if (!parsed.success) return error(response, 422, 'Validation Failed');
  const inReplyToId = requestedRoot(context, request);
  if (inReplyToId === false) return error(response, 404, 'Not Found');
  const target = discussion(request);
  if (target.number === undefined) return error(response, 404, 'Not Found');
  const date = context.writeClock();
  const result = await commitComment(context.writes, {
    kind: context.kind,
    path: request.originalUrl.split('?', 1)[0] ?? '',
    draft: {
      ...target,
      number: target.number,
      body: parsed.data.body,
      author: {id: user.id, login: user.login, type: 'User'},
      createdAt: date,
      updatedAt: date,
      inReplyToId
    }
  });
  context.recordOutcome(result.outcome);
  if (result.outcome !== 'created') return error(response, result.status, result.message);
  return response.status(201).json(project(context, result.item));
}

/** Register comment routes against an isolated fixture copy.
 * @param router Express router supplied by the simulator.
 * @param store Seeded simulator store.
 * @param options Validated comment fixtures and fault rules.
 * @param runtime API prefix, configured origin and write clock from the composition root.
 * @throws Error if fixture identities, targets or reply roots are inconsistent.
 */
export function registerCommentRoutes(
  router: Router,
  store: ExtendedSimulationStore,
  options: ParsedCommentsOptions,
  runtime: {
    mount: string;
    apiUrl: string | undefined;
    writeClock: WriteClock;
    recordOutcome: (kind: CommentKind, outcome: WriteOutcome, status: number) => void;
  }
): void {
  const model = readCommentModel(store);
  validateBearerUsers(model, options.bearerUsers);
  const access = commentOperations(store);
  const selectFault = createFaultSelector(options.faults);
  const {mount, apiUrl, writeClock} = runtime;
  const readContext = (request: Request, kind: CommentKind, route: string): ReadContext => ({
    queries: access.queries(kind),
    canonicalOwnership: options.canonicalOwnership,
    urls: buildBaseUrls({protocol: request.protocol, host: request.headers.host}, mount, apiUrl),
    kind,
    route
  });
  const read =
    (kind: CommentKind, route: string, handler: typeof listComment) => (request: Request, response: Response) =>
      handler(readContext(request, kind, route), request, response);
  const write = (kind: CommentKind, route: string) => (request: Request, response: Response) => {
    let outcome: WriteOutcome = 'refused';
    const context: RouteContext = {
      ...readContext(request, kind, route),
      store,
      writeClock,
      writes: {selectFault, validate: access.validate, append: access.append},
      recordOutcome: (value) => {
        outcome = value;
      }
    };
    response.once('finish', () => runtime.recordOutcome(kind, outcome, response.statusCode));
    return writeComment(context, request, response);
  };
  router.get(mount + commentRoutes.issueSingle, read('issue', commentRoutes.issueSingle, singleComment));
  router.get(mount + commentRoutes.issueList, read('issue', commentRoutes.issueList, listComment));
  router.post(mount + commentRoutes.issueList, write('issue', commentRoutes.issueList));
  router.get(mount + commentRoutes.reviewSingle, read('review', commentRoutes.reviewSingle, singleComment));
  router.get(mount + commentRoutes.reviewList, read('review', commentRoutes.reviewList, listComment));
  router.post(mount + commentRoutes.reviewWrite, write('review', commentRoutes.reviewWrite));
}
