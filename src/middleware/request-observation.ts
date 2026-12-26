/**
 * @file Report completed responses using route templates without request data.
 *
 * The protected-requests middleware installs this observer for both parser
 * failures and successful requests. Only shared comment route templates,
 * /health, /graphql and /user receive named labels. Other paths become /unmapped so
 * a bounded log can expose retry history without disclosing input paths.
 */
import type {RequestHandler, Response} from 'express';
import {z} from 'zod';
import {commentRoutes, type RequestObservation} from '../http/comment-routes.ts';

const routeKey = Symbol('observation route');
type ObservedResponse = Response & {[routeKey]?: string};

/** Attach a route label to this response without using extension-owned locals.
 * @param response Response awaiting completion.
 * @param route Candidate template, allowlisted again at emission.
 */
export function recordRoute(response: ObservedResponse, route: string): void {
  response[routeKey] = route;
}

const publicTemplates = z.enum(Object.values(commentRoutes));

/** Keep unknown routes anonymous, including arbitrary caller extensions. */
function observationRoute(path: string, response: ObservedResponse, apiRoot: string): string {
  const template = publicTemplates.safeParse(response[routeKey]);
  if (template.success) return template.data;
  if (path === '/health' || path === '/graphql') return path;
  if (path === '/user' || path === `${apiRoot}/user`) return '/user';
  return '/unmapped';
}

/**
 * Attach a per-server sequence and optional fixture clock before dispatch.
 *
 * @param notify Optional observer of completed requests.
 * @param now Optional fixed timestamp used for both HTTP Date and comment writes.
 * @param apiRoot Normalized API prefix for identity requests.
 * @returns Middleware for the simulator router.
 */
export function requestObservationMiddleware(
  notify: ((event: RequestObservation) => void) | undefined,
  now: string | undefined,
  apiRoot: string
): RequestHandler {
  let sequence = 0;
  const date = now === undefined ? undefined : new Date(now).toUTCString();
  return (request, response, next) => {
    if (date) response.setHeader('Date', date);
    if (notify) {
      const {method, path} = request;
      response.once('finish', () => {
        const route = observationRoute(path, response, apiRoot);
        try {
          notify({sequence: ++sequence, method, route, status: response.statusCode});
        } catch {
          // An observer failure must never interrupt another client's request.
        }
      });
    }
    next();
  };
}

/**
 * Collect a bounded history of completed requests for one simulation.
 *
 * @throws ZodError if capacity is outside the supported integer range.
 * @param capacity Maximum retained events, from 1 to 10,000.
 * @returns A callback for the simulator and an independent snapshot reader.
 * @example
 * ```ts
 * const log = createRequestLog(100);
 * const app = simulation({onRequest: log.onRequest});
 * const {requests, lost} = log.snapshot();
 * ```
 */
export function createRequestLog(capacity = 1024) {
  const limit = z.number().int().min(1).max(10_000).parse(capacity);
  const events: RequestObservation[] = [];
  let lost = false;
  return {
    /** Record one completed request and discard the oldest on overflow. */
    onRequest(event: RequestObservation) {
      if (events.length === limit) {
        events.shift();
        lost = true;
      }
      events.push(Object.freeze({...event}));
    },
    /** Read the current ordered tail and whether any earlier events were lost. */
    snapshot() {
      return {
        /** Completed requests in sequence order, oldest first. */
        requests: [...events],
        /** True once the oldest retained event has been evicted. */
        lost
      };
    }
  };
}
