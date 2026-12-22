/**
 * @file Express routes translating GitHub comment requests to domain operations.
 *
 * When enabled, extend-api.ts registers handlers using the commentRoutes
 * templates shared with diagnostics. readCommentModel supplies fixture data.
 * commitComment orders writes around faults selected by createFaultTaker.
 * Both reads and writes use projectComment to build the client response.
 */
import type {Request, Response, Router} from 'express';
import {z} from 'zod';
import type {WriteOutcome} from '../http/comment-metrics.ts';
import {commentRoutes} from '../http/comment-routes.ts';
import {buildBaseUrls, type BaseUrls} from '../http/request-url.ts';
import {resolveActorContext, type observeAuthenticationFailure} from '../store/actors.ts';
import {commentOperations} from '../store/comment-operations.ts';
import {commitComment, type Outcome} from './comment-write.ts';
import {commentBodySchema, commentTimestamp, type Comment, type CommentKind} from '../store/comments.ts';
import {recordRoute} from '../middleware/request-observation.ts';
import {validateBearerUsers} from '../middleware/bearer-resolver.ts';
import {readCommentModel} from '../store/comment-model.ts';
import type {ExtendedSimulationStore} from '../store/index.ts';
import {createFaultTaker} from './comment-faults.ts';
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
  resolveUser: (request: Request) => ReturnType<typeof actorUser>;
  writes: Parameters<typeof commitComment>[0];
  writeClock: WriteClock;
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
function actorUser(
  store: ExtendedSimulationStore,
  request: Request,
  route: string,
  observe: typeof observeAuthenticationFailure
) {
  const context = request.simulacatActor;
  const resolved = context && resolveActorContext(store, context);
  if (resolved?.kind === 'authenticated') return resolved.user;
  observe('rest', resolved?.resolvedActor ?? {kind: 'anonymous'}, route, context?.observationContext);
  return;
}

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
async function writeComment(context: RouteContext, request: Request): Promise<Outcome> {
  if (!validTarget(context, request)) return {outcome: 'refused', reason: 'missing'};
  const user = context.resolveUser(request);
  if (!user) return {outcome: 'refused', reason: 'authentication'};
  const parsed = commentBodySchema.safeParse(request.body);
  if (!parsed.success) return {outcome: 'refused', reason: 'validation'};
  const inReplyToId = requestedRoot(context, request);
  if (inReplyToId === false) return {outcome: 'refused', reason: 'missing'};
  const target = discussion(request);
  if (target.number === undefined) return {outcome: 'refused', reason: 'missing'};
  const date = context.writeClock();
  return commitComment(context.writes, {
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
}

/** Translate a classified failure only at the HTTP response boundary. */
function writeError(response: Response, result: Exclude<Outcome, {outcome: 'created'}>) {
  if (result.outcome === 'refused') {
    if (result.reason === 'authentication') return error(response, 401, 'Authentication required');
    if (result.reason === 'validation') return error(response, 422, 'Validation Failed');
    return error(response, 404, 'Not Found');
  }
  if ('fault' in result) return error(response, result.fault.status, 'Simulated failure');
  return error(response, result.outcome === 'conflict' ? 409 : 500, 'Comment write failed');
}

/** Observe the completed response and map one classified write to HTTP. */
async function respondToWrite(
  context: RouteContext,
  request: Request,
  response: Response,
  recordOutcome: (kind: CommentKind, outcome: WriteOutcome, status: number) => void
) {
  recordRoute(response, context.route);
  const result = await writeComment(context, request);
  response.once('finish', () => recordOutcome(context.kind, result.outcome, response.statusCode));
  if (result.outcome !== 'created') return writeError(response, result);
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
    observeAuthenticationFailure: typeof observeAuthenticationFailure;
    recordOutcome: (kind: CommentKind, outcome: WriteOutcome, status: number) => void;
  }
): void {
  const model = readCommentModel(store);
  validateBearerUsers(model, options.bearerUsers);
  const access = commentOperations(store);
  const takeFault = createFaultTaker(options.faults);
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
    const context: RouteContext = {
      ...readContext(request, kind, route),
      resolveUser: (incoming) => actorUser(store, incoming, route, runtime.observeAuthenticationFailure),
      writeClock,
      writes: {takeFault, validate: access.validate, append: access.append}
    };
    return respondToWrite(context, request, response, runtime.recordOutcome);
  };
  router.get(mount + commentRoutes.issueSingle, read('issue', commentRoutes.issueSingle, singleComment));
  router.get(mount + commentRoutes.issueList, read('issue', commentRoutes.issueList, listComment));
  router.post(mount + commentRoutes.issueList, write('issue', commentRoutes.issueList));
  router.get(mount + commentRoutes.reviewSingle, read('review', commentRoutes.reviewSingle, singleComment));
  router.get(mount + commentRoutes.reviewList, read('review', commentRoutes.reviewList, listComment));
  router.post(mount + commentRoutes.reviewWrite, write('review', commentRoutes.reviewWrite));
}
