/**
 * @file Stable actor contract reexports for REST, GraphQL and consumers.
 *
 * Import actor helpers here to share identity selection across transports while
 * keeping parsing, authentication and diagnostics in separate modules.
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
