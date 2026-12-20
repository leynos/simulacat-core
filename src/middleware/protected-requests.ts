/** @file Keep foundation request data out of opt-in simulator diagnostics. */
import type {ErrorRequestHandler, Router} from 'express';
import {z} from 'zod';
import type {RequestObservation} from '../rest/comments.ts';
import {requestIdHeader, correlationIdHeader} from '../store/actors.ts';
import type {ExtendedSimulationStore} from '../store/index.ts';
import {requestObservationMiddleware} from './request-observation.ts';

type Options = {
  /** Normalized REST prefix. */
  mount: string;
  /** Optional fixed clock. */
  now: string | undefined;
  /** Per-server observer. */
  onRequest: ((event: RequestObservation) => void) | undefined;
};

const parserFailure = z.object({type: z.enum(['entity.parse.failed', 'entity.too.large'])});

/** Parsing precedes routing, so only recognize the two known write shapes. */
function writeTemplate(path: string, mount: string) {
  if (!path.startsWith(mount)) return '/unmapped';
  const local = path.slice(mount.length);
  if (/^\/repos\/[^/]+\/[^/]+\/issues\/[^/]+\/comments\/?$/i.test(local))
    return '/repos/:owner/:repo/issues/:number/comments';
  if (/^\/repos\/[^/]+\/[^/]+\/pulls\/[^/]+\/comments\/[^/]+\/replies\/?$/i.test(local))
    return '/repos/:owner/:repo/pulls/:number/comments/:root/replies';
  return '/unmapped';
}

/**
 * Install one observation sequence covering parser failures and normal requests.
 * @param router Foundation application after body parsing.
 * @param store Per-instance actions looked up by foundation on each request.
 * @param options Redacted observation settings.
 */
export function protectRequests(router: Router, store: ExtendedSimulationStore, options: Options) {
  // Foundation dispatches before our middleware. Substitute an empty update
  // at the action boundary so raw inputs never enter its simulation page.
  const actions = {simulationLog: () => store.actions.batchUpdater([])};
  Object.assign(store.actions, actions);
  const observe = requestObservationMiddleware(options.onRequest, options.now, options.mount);
  const handleFailure: ErrorRequestHandler = (error, request, response, next) => {
    const failure = parserFailure.safeParse(error);
    if (!failure.success) return next(error);
    const oversized = failure.data.type === 'entity.too.large';
    response.locals['observationRoute'] = writeTemplate(request.path, options.mount);
    observe(request, response, () => {
      response.status(oversized ? 413 : 400).json({message: oversized ? 'Payload Too Large' : 'Problems parsing JSON'});
    });
  };
  router.use(handleFailure);
  router.use((request, response, next) => {
    // Actor and URL diagnostics normally echo caller-supplied correlation IDs.
    Reflect.deleteProperty(request.headers, requestIdHeader);
    Reflect.deleteProperty(request.headers, correlationIdHeader);
    observe(request, response, next);
  });
}
