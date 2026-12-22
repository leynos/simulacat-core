/**
 * @file Register Express comment routes and translate classified writes to HTTP.
 *
 * The composition root supplies fixture access, actor diagnostics and a
 * listener-local clock. Read handlers own GET translation; prepareWrite owns
 * POST validation; this adapter records route and write outcome observations.
 */
import type {Request, Response, Router} from 'express';
import type {WriteOutcome} from '../http/comment-metrics.ts';
import {commentRoutes} from '../http/comment-routes.ts';
import {buildBaseUrls} from '../http/request-url.ts';
import {resolveActorContext, type observeAuthenticationFailure} from '../store/actors.ts';
import {commentOperations} from '../store/comment-operations.ts';
import type {CommentKind} from '../store/comments.ts';
import type {ExtendedSimulationStore} from '../store/index.ts';
import {readCommentModel} from '../store/comment-model.ts';
import {validateBearerUsers} from '../middleware/bearer-resolver.ts';
import {recordRoute} from '../middleware/request-observation.ts';
import {createFaultTaker} from './comment-faults.ts';
import type {ParsedCommentsOptions} from './comment-options.ts';
import {listComment, singleComment} from './comment-read-handlers.ts';
import {project, type ReadContext} from './comment-route-context.ts';
import {commitComment, type Outcome} from './comment-write.ts';
import {prepareWrite, type WriteContext} from './comment-write-request.ts';
export {commentsSchema, type CommentsOptions} from './comment-options.ts';
export type {RequestObservation} from '../http/comment-routes.ts';

/** Send a GitHub-shaped error response. */
const error = (response: Response, status: number, message: string) => response.status(status).json({message});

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

/** Keep unexpected route errors out of Express's stack-printing fallback. */
async function protectedRoute(response: Response, message: string, run: () => Response | Promise<Response>) {
  try {
    return await run();
  } catch {
    if (response.headersSent) return response.end();
    return error(response, 500, message);
  }
}

/** Translate one classified write to HTTP while retaining storage outcome. */
async function respondToWrite(
  context: WriteContext,
  request: Request,
  response: Response,
  observation: {
    observe: typeof observeAuthenticationFailure;
    setOutcome: (outcome: WriteOutcome) => void;
  }
) {
  const prepared = prepareWrite(context, request);
  if (prepared.kind === 'authentication') {
    observation.observe('rest', prepared.actor, context.route, prepared.observationContext);
  }
  const result = prepared.kind === 'command' ? await commitComment(context.writes, prepared.command) : prepared.result;
  observation.setOutcome(result.outcome);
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
    writeClock: () => string;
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
    (kind: CommentKind, route: string, handler: typeof listComment) => (request: Request, response: Response) => {
      recordRoute(response, route);
      return protectedRoute(response, 'Comment read failed', () =>
        handler(readContext(request, kind, route), request, response)
      );
    };
  const write = (kind: CommentKind, route: string) => (request: Request, response: Response) => {
    recordRoute(response, route);
    let outcome: WriteOutcome = 'write-failure';
    response.once('finish', () => runtime.recordOutcome(kind, outcome, response.statusCode));
    return protectedRoute(response, 'Comment write failed', () => {
      const context: WriteContext = {
        ...readContext(request, kind, route),
        resolveActor: (actor) => actor && resolveActorContext(store, actor),
        writeClock,
        writes: {takeFault, validate: access.validate, append: access.append}
      };
      return respondToWrite(context, request, response, {
        observe: runtime.observeAuthenticationFailure,
        setOutcome(value) {
          outcome = value;
        }
      });
    });
  };
  router.get(mount + commentRoutes.issueSingle, read('issue', commentRoutes.issueSingle, singleComment));
  router.get(mount + commentRoutes.issueList, read('issue', commentRoutes.issueList, listComment));
  router.post(mount + commentRoutes.issueList, write('issue', commentRoutes.issueList));
  router.get(mount + commentRoutes.reviewSingle, read('review', commentRoutes.reviewSingle, singleComment));
  router.get(mount + commentRoutes.reviewList, read('review', commentRoutes.reviewList, listComment));
  router.post(mount + commentRoutes.reviewWrite, write('review', commentRoutes.reviewWrite));
}
