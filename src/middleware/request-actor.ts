/**
 * @file Express middleware for attaching request-scoped actor context.
 *
 * The middleware keeps HTTP header parsing at the adapter boundary and exposes
 * the same actor context to built-in handlers and caller-provided routes.
 */
import type {ActorTelemetry} from '../store/actors/types.ts';
import {contextFromSelection} from '../store/actors/context.ts';
import type {BearerResolver} from './bearer-resolver.ts';
import type {RequestHandler} from 'express';
import {buildActorContext, observeParsedRequestActor} from '../store/actors.ts';

/**
 * Builds middleware that attaches `req.simulacatActor` once per request.
 *
 * The returned Express `RequestHandler` mutates `request.simulacatActor` with
 * the context from `buildActorContext`, records one REST parse observation via
 * `observeParsedRequestActor`, and then calls `next()`.
 *
 * @example
 * ```ts
 * router.use(requestActorMiddleware());
 * ```
 *
 * @param resolveBearer Optional resolver for synthetic user identities.
 * @param telemetry Optional listener counter and debug policy.
 * @param observe Optional parse observer.
 * @returns Express middleware that decorates `request.simulacatActor`,
 * observes the parse result, and calls `next()`.
 */
export const requestActorMiddleware = (
  resolveBearer?: BearerResolver,
  telemetry?: ActorTelemetry,
  observe = observeParsedRequestActor
): RequestHandler => {
  return (request, _response, next) => {
    const bearer = resolveBearer?.(request);
    const headers = {get: (name: string) => request.get(name)};
    const context = bearer
      ? contextFromSelection({actor: bearer, source: 'preferred', outcome: 'parsed'}, headers, telemetry)
      : buildActorContext(headers, telemetry);
    request.simulacatActor = context;
    observe('rest', context.parseResult, context.observationContext);
    next();
  };
};
