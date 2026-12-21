/**
 * @file Stable actor contract reexports for REST, GraphQL and consumers.
 *
 * Use this facade to share actor selection across transports. It re-exports
 * contracts from actors/types.ts, parsing and resolution from
 * actors/identity.ts, authentication from actors/context.ts and diagnostic
 * helpers from actors/observability.ts.
 */
export {
  requestActorHeader,
  legacySimulacatUserHeader,
  legacyGitHubUserHeader,
  requestIdHeader,
  correlationIdHeader
} from './actors/types.ts';
export type {
  HeaderReader,
  AnonymousActor,
  UserActor,
  AppActor,
  InstallationActor,
  RequestActor,
  ResolvedRequestActor,
  ActorObservationContext,
  RequestActorParseResult,
  SimulacatRequestActor,
  ActorContextCarrier,
  ResolvedActorResult,
  RequireUserActorInput,
  RequiredUserActor,
  RequiredUserActorFailure,
  RequireUserActorResult
} from './actors/types.ts';
export {
  getActorObservabilityCounters,
  getActorObservabilityMetrics,
  resetActorObservationCounters,
  observeSelectedActor,
  observeParsedRequestActor,
  observeResolvedRequestActor,
  observeAuthenticationFailure
} from './actors/observability.ts';
export {
  parseActorHeaderValue,
  parseRequestActor,
  parseRequestActorWithDiagnostics,
  resolveRequestActor
} from './actors/identity.ts';

export {
  requestIdFromHeaders,
  selectAuthenticatedUser,
  buildActorContext,
  resolveActorContext,
  getActorContext,
  requireUserActor
} from './actors/context.ts';
