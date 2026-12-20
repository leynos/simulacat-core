/**
 * @file Express middleware for attaching request-scoped actor context.
 *
 * The middleware keeps HTTP header parsing at the adapter boundary and exposes
 * the same actor context to built-in handlers and caller-provided routes.
 */
import {requestActorHeader, legacyGitHubUserHeader, legacySimulacatUserHeader} from '../store/actors.ts';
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
 * @param bearerUsers Explicit synthetic bearer token mappings.
 * @returns Express middleware that decorates `request.simulacatActor`,
 * observes the parse result, and calls `next()`.
 */
export const requestActorMiddleware = (bearerUsers: ReadonlyMap<string, string> = new Map()): RequestHandler => {
  return (request, _response, next) => {
    const actorHeader = request.get(requestActorHeader);
    const legacyHeader = request.get(legacyGitHubUserHeader) ?? request.get(legacySimulacatUserHeader);
    const selected = actorHeader ?? legacyHeader;
    const token = /^Bearer (.+)$/i.exec(request.get('authorization') ?? '')?.[1];
    const login = selected === undefined ? bearerUsers.get(token ?? '') : undefined;
    const context = buildActorContext({
      get: (name) => {
        if (name === requestActorHeader && login) return `user:${login}`;
        return request.get(name);
      }
    });
    request.simulacatActor = context;
    observeParsedRequestActor('rest', context.parseResult, context.observationContext);
    next();
  };
};
