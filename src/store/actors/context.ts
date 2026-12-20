/** @file Request-scoped actor selection and authentication. */
import type {GitHubUser} from '../entities.ts';
import type {ExtendedSimulationStore} from '../index.ts';
import {
  requestIdHeader,
  correlationIdHeader,
  type HeaderReader,
  type SimulacatRequestActor,
  type ActorContextCarrier,
  type ResolvedRequestActor,
  type ResolvedActorResult,
  type RequireUserActorInput,
  type RequireUserActorResult
} from './types.ts';
import {parseRequestActorWithDiagnostics, resolveRequestActor} from './identity.ts';
import {observeResolvedRequestActor, observeSelectedActor, observeAuthenticationFailure} from './observability.ts';

/**
 * Extracts a request correlation identifier from supported headers.
 *
 * @param headers Header reader supplied by REST or GraphQL adapters.
 * @returns The first non-blank request id, or undefined when none is present.
 */
export const requestIdFromHeaders = (headers: HeaderReader): string | undefined => {
  const requestId = headers.get(requestIdHeader)?.trim();
  if (requestId) return requestId;
  const correlationId = headers.get(correlationIdHeader)?.trim();
  return correlationId || undefined;
};

/**
 * Returns the resolved GitHub user for user actors.
 *
 * Returns undefined for anonymous, app, installation, and unresolved actors.
 *
 * @param actor Resolved request actor.
 * @returns Seeded user for a resolved user actor, otherwise undefined.
 */
export const selectAuthenticatedUser = (actor: ResolvedRequestActor): GitHubUser | undefined => {
  return actor.kind === 'user' ? actor.user : undefined;
};
/**
 * Builds request-scoped actor context from inbound headers.
 *
 * `buildActorContext` derives `parseResult` with
 * `parseRequestActorWithDiagnostics`, copies `parseResult.actor` into the
 * top-level `actor` field for convenient access, and includes
 * `observationContext.requestId` when `requestIdFromHeaders` finds a
 * correlation header.
 *
 * @example
 * ```ts
 * const context = buildActorContext({get: (name) => request.get(name)});
 * ```
 *
 * @param headers Transport-neutral header reader.
 * @returns `SimulacatRequestActor` with parsed actor diagnostics and optional
 * request correlation details.
 */
export const buildActorContext = (headers: HeaderReader): SimulacatRequestActor => {
  const parseResult = parseRequestActorWithDiagnostics(headers);
  const requestId = requestIdFromHeaders(headers);
  return requestId === undefined
    ? {actor: parseResult.actor, parseResult}
    : {actor: parseResult.actor, parseResult, observationContext: {requestId}};
};

/**
 * Resolves actor context against the current simulation store state.
 *
 * @example
 * ```ts
 * const result = resolveActorContext(simulationStore, request.simulacatActor);
 * ```
 *
 * @param simulationStore Store containing seeded users and installations.
 * @param context Request actor context built from inbound headers.
 * @returns Authenticated or unauthenticated actor resolution result.
 */
export const resolveActorContext = (
  simulationStore: ExtendedSimulationStore,
  context: SimulacatRequestActor
): ResolvedActorResult => {
  const state = simulationStore.store.getState();
  const resolvedActor = resolveRequestActor(context.actor, {
    users: simulationStore.schema.users.selectTableAsList(state),
    installations: simulationStore.schema.installations.selectTableAsList(state)
  });
  const user = selectAuthenticatedUser(resolvedActor);

  return user === undefined ? {kind: 'unauthenticated', resolvedActor} : {kind: 'authenticated', resolvedActor, user};
};

/**
 * Reads actor context attached by the Express request-actor middleware.
 *
 * @example
 * ```ts
 * const context = getActorContext(request);
 * ```
 *
 * @param request Express request that may have passed through middleware.
 * @returns Middleware-attached actor context, or undefined before middleware.
 */
export const getActorContext = (request: ActorContextCarrier): SimulacatRequestActor | undefined => {
  return request.simulacatActor;
};

/**
 * Selects a required authenticated user for REST or GraphQL handlers.
 *
 * The helper resolves the request actor against seeded users and
 * installations, emits resolution and selected-actor observations, and emits
 * an authentication-failure observation when the actor is not a resolved user.
 * Callers receive a discriminated union: success includes `{resolvedActor,
 * user}`, while failure includes `{failure: 'unauthenticated', resolvedActor}`.
 *
 * @example
 * ```ts
 * const result = requireUserActor({transport: 'rest', surface: 'GET /user', context}, store);
 * if ('failure' in result) return response.status(401).json({message: 'Authentication required'});
 * ```
 *
 * @param input Transport, surface, and normalized request actor context.
 * @param simulationStore Store containing seeded users and installations.
 * @returns Authenticated user selection or an unauthenticated failure result.
 */
export const requireUserActor = (
  input: RequireUserActorInput,
  simulationStore: ExtendedSimulationStore
): RequireUserActorResult => {
  const {context, surface, transport} = input;
  const result = resolveActorContext(simulationStore, context);
  observeResolvedRequestActor(transport, context.actor, result.resolvedActor, context.observationContext);
  observeSelectedActor(transport, result.resolvedActor, context.observationContext);

  if (result.kind === 'authenticated') {
    return {resolvedActor: result.resolvedActor, user: result.user};
  }

  observeAuthenticationFailure(transport, result.resolvedActor, surface, context.observationContext);
  return {failure: 'unauthenticated', resolvedActor: result.resolvedActor};
};
