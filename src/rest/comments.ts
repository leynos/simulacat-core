/** @file Express routes translating GitHub comment requests to domain operations. */
import type {Request, Response, Router} from 'express';
import {z} from 'zod';
import type {WriteOutcome} from '../http/comment-metrics.ts';
import {commentRoutes} from '../http/comment-routes.ts';
import {buildBaseUrls, type BaseUrls} from '../http/request-url.ts';
import {resolveActorContext} from '../store/actors.ts';
import {dispatchWrite} from '../store/actions/dispatch.ts';
import {
  CommentDomainError,
  hasCommentTarget,
  resolveReplyRoot,
  validateComment,
  sameDiscussion
} from '../store/comment-domain.ts';
import {selectCommentPage} from '../store/comment-query.ts';
import {commentAccess} from '../store/comment-repository.ts';
import {commentTimestamp, type Comment, type CommentKind} from '../store/comments.ts';
import {validateBearerUsers} from '../middleware/bearer-resolver.ts';
import {readCommentModel} from '../store/comment-model.ts';
import {commentCompletion, type CreateCommentResult} from '../store/actions/comment.ts';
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
/** Mark the public route template for redacted observation. */
const record = (response: Response, route: string): void => {
  response.locals['observationRoute'] = route;
};
/** Return route coordinates after Express has matched named segments. */
const discussion = (request: Request) => {
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo, number} = request.params as {owner: string; repo: string; number: string};
  return {owner, repo, number: num(number)};
};
/** Return whether a repository exists in the current domain read model. */
const hasRepository = (context: ReadContext, request: Request): boolean => {
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo} = request.params as {owner: string; repo: string};
  return context.model.repositories.some((row) => row.owner === owner && row.name === repo);
};

/** Injected write clock, captured when the listener is registered. */
type WriteClock = () => string;
/** Dependencies shared by comment route handlers. */
type ReadContext = {
  model: ReturnType<typeof readCommentModel>;
  canonicalOwnership: boolean;
  urls: BaseUrls;
  kind: CommentKind;
  route: string;
  family: ReturnType<typeof commentAccess>['family'];
};
type RouteContext = ReadContext & {
  store: ExtendedSimulationStore;
  reserveId: ReturnType<typeof commentAccess>['reserveId'];
  selectFault: ReturnType<typeof createFaultSelector>;
  writeClock: WriteClock;
  outcome: WriteOutcome;
};

/** Project a comment using current repository ownership. */
const project = (context: ReadContext, item: Comment) => {
  const pullRequests = context.model.pullRequests;
  return projectComment(item, context.kind, {
    urls: context.urls,
    canonicalOwnership: context.canonicalOwnership,
    isPullRequest: pullRequests.some((pull) => sameDiscussion(pull, item))
  });
};

/** Validate a numbered route target without making a store mutation. */
const validTarget = (context: ReadContext, request: Request): boolean => {
  const target = discussion(request);
  return (
    target.number !== undefined &&
    hasCommentTarget(context.model, context.kind, {
      ...target,
      number: target.number
    })
  );
};

/** List a page selected by the domain query. */
function listComment(context: ReadContext, request: Request, response: Response) {
  record(response, context.route);
  if (!validTarget(context, request)) return error(response, 404, 'Not Found');
  const parsed = z
    .object({
      page: z.coerce.number().int().positive().default(1),
      per_page: z.coerce.number().int().min(1).max(100).default(30),
      since: commentTimestamp.optional()
    })
    .safeParse(request.query);
  if (!parsed.success) return error(response, 400, 'Bad Request');
  const target = discussion(request);
  // SAFETY: validTarget has already checked this same path segment.
  const number = target.number as number;
  const selected = selectCommentPage(context.family(context.kind), {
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
  record(response, context.route);
  if (!hasRepository(context, request)) return error(response, 404, 'Not Found');
  // SAFETY: Express supplies named segments for these registered routes.
  const {owner, repo, id} = request.params as {owner: string; repo: string; id: string};
  const item = context
    .family(context.kind)
    .find((row) => row.owner === owner && row.repo === repo && row.id === num(id));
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
  return resolveReplyRoot(context.model, {...target, number: target.number}, root) ?? false;
};

/** Persist one validated comment through the shared store action. */
const appendComment = async (
  context: RouteContext,
  request: Request,
  input: {body: string; author: {id: number; login: string}; inReplyToId: number | undefined}
): Promise<Comment | undefined> => {
  const target = discussion(request);
  // SAFETY: validTarget has already checked this same path segment.
  const number = target.number as number;
  const date = context.writeClock();
  const item: Comment = {
    owner: target.owner,
    repo: target.repo,
    number,
    id: context.reserveId(context.kind),
    body: input.body,
    author: {id: input.author.id, login: input.author.login, type: 'User'},
    createdAt: date,
    updatedAt: date
  };
  if (input.inReplyToId !== undefined) item.inReplyToId = input.inReplyToId;
  let result: CreateCommentResult | undefined;
  await dispatchWrite(
    context.store.store,
    context.store.actions.createComment({
      kind: context.kind,
      comment: item,
      [commentCompletion]: (completed) => {
        result = completed;
      }
    })
  );
  if (!result?.ok) return undefined;
  const stored = context.family(context.kind).find((row) => row.id === item.id);
  return stored === result.comment ? stored : undefined;
};

/** Check domain relationships before any one-shot fault is consumed. */
const validateWriteIntent = (
  context: RouteContext,
  request: Request,
  author: {id: number; login: string},
  inReplyToId: number | undefined
): CommentDomainError | undefined => {
  const target = discussion(request);
  // SAFETY: validTarget has checked the same numbered route segment.
  const number = target.number as number;
  try {
    validateComment(context.model, context.kind, {
      ...target,
      number,
      author: {...author, type: 'User'},
      inReplyToId
    });
  } catch (error) {
    if (error instanceof CommentDomainError) return error;
    throw error;
  }
  return undefined;
};

/** Translate a validated write request, including one-shot fault controls. */
async function writeComment(context: RouteContext, request: Request, response: Response) {
  record(response, context.route);
  if (!validTarget(context, request)) return error(response, 404, 'Not Found');
  const user = actorUser(context.store, request);
  if (!user) return error(response, 401, 'Authentication required');
  const parsed = z.object({body: z.string().min(1)}).safeParse(request.body);
  if (!parsed.success) return error(response, 422, 'Validation Failed');
  const inReplyToId = requestedRoot(context, request);
  if (inReplyToId === false) return error(response, 404, 'Not Found');
  const failure = validateWriteIntent(context, request, user, inReplyToId);
  if (failure) return error(response, failure.reason === 'unknown-author' ? 401 : 404, 'Not Found');
  return commitComment(context, request, response, {body: parsed.data.body, author: user, inReplyToId});
}

/** Consume an optional fault and commit a validated comment. */
async function commitComment(
  context: RouteContext,
  request: Request,
  response: Response,
  input: {body: string; author: {id: number; login: string}; inReplyToId: number | undefined}
) {
  const [path] = request.originalUrl.split('?', 1);
  const selected = context.selectFault(request.method, path ?? '');
  if (selected?.phase === 'before') {
    context.outcome = 'before';
    return error(response, selected.status, 'Simulated failure');
  }
  const item = await appendComment(context, request, input);
  if (!item) {
    context.outcome = 'conflict';
    return error(response, 409, 'Comment write failed');
  }
  context.outcome = selected ? 'after' : 'created';
  if (selected) return error(response, selected.status, 'Simulated failure');
  return response.status(201).json(project(context, item));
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
  const access = commentAccess(store);
  const selectFault = createFaultSelector(options.faults);
  const {mount, apiUrl, writeClock} = runtime;
  const readContext = (request: Request, kind: CommentKind, route: string): ReadContext => ({
    model: readCommentModel(store),
    canonicalOwnership: options.canonicalOwnership,
    urls: buildBaseUrls({protocol: request.protocol, host: request.headers.host}, mount, apiUrl),
    kind,
    route,
    family: access.family
  });
  const read =
    (kind: CommentKind, route: string, handler: typeof listComment) => (request: Request, response: Response) =>
      handler(readContext(request, kind, route), request, response);
  const write = (kind: CommentKind, route: string) => (request: Request, response: Response) => {
    const context: RouteContext = {
      ...readContext(request, kind, route),
      store,
      reserveId: access.reserveId,
      selectFault,
      writeClock,
      outcome: 'refused'
    };
    response.once('finish', () => runtime.recordOutcome(kind, context.outcome, response.statusCode));
    return writeComment(context, request, response);
  };
  router.get(mount + commentRoutes.issueSingle, read('issue', commentRoutes.issueSingle, singleComment));
  router.get(mount + commentRoutes.issueList, read('issue', commentRoutes.issueList, listComment));
  router.post(mount + commentRoutes.issueList, write('issue', commentRoutes.issueList));
  router.get(mount + commentRoutes.reviewSingle, read('review', commentRoutes.reviewSingle, singleComment));
  router.get(mount + commentRoutes.reviewList, read('review', commentRoutes.reviewList, listComment));
  router.post(mount + commentRoutes.reviewWrite, write('review', commentRoutes.reviewWrite));
}
