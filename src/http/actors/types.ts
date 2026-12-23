/**
 * @file Request actor headers, principals and result contracts.
 *
 * Header parsers and transport adapters share these types so an unresolved
 * selection remains distinguishable from an authenticated fixture identity.
 */
import type {GitHubAppInstallation, GitHubUser} from '../../store/entities.ts';

/** Header used to select the request actor for REST and GraphQL calls. */
export const requestActorHeader = 'x-simulacat-actor';

/** Legacy header that selects an authenticated user actor by login. */
export const legacySimulacatUserHeader = 'x-simulacat-user';

/** GitHub-compatible legacy header that selects a user actor by login. */
export const legacyGitHubUserHeader = 'x-github-user';

/** Preferred request correlation header included in actor diagnostic logs. */
export const requestIdHeader = 'x-request-id';

/** Alternate request correlation header included in actor diagnostic logs. */
export const correlationIdHeader = 'x-correlation-id';

/** Minimal header reader accepted by request actor parsing helpers. */
export type HeaderReader = {
  /** Return the header value for `name`, or nullish when it is absent. */
  get(name: string): string | null | undefined;
};

/** Anonymous request actor used when no authenticated principal is selected. */
export type AnonymousActor = {
  /** Discriminator for unauthenticated simulator requests. */
  kind: 'anonymous';
};

/** User request actor identified by a GitHub login, for example `user:dev`. */
export type UserActor = {
  /** Discriminator for authenticated user requests. */
  kind: 'user';

  /** Login used to resolve the actor against seeded `GitHubUser` rows. */
  login: string;
};

/** GitHub App request actor identified by either app id or slug. */
export type AppActor = {
  /** Discriminator for GitHub App requests. */
  kind: 'app';

  /** Numeric app id parsed from `app:<id>` when the identifier is numeric. */
  appId?: number;

  /** App slug parsed from `app:<slug>` when the identifier is non-numeric. */
  slug?: string;
};

/** Installation request actor identified by a GitHub App installation id. */
export type InstallationActor = {
  /** Discriminator for installation-scoped requests. */
  kind: 'installation';

  /** Installation id parsed from `installation:<id>`. */
  installationId: number;
};

/** Parsed request actor before fixture-backed store resolution. */
export type RequestActor = AnonymousActor | UserActor | AppActor | InstallationActor;

/**
 * Request actor after matching against seeded users or installations.
 *
 * User actors include a `GitHubUser` only when their login resolves. App and
 * installation actors may include a `GitHubAppInstallation` for later policy
 * decisions.
 */
export type ResolvedRequestActor =
  | AnonymousActor
  | (UserActor & {user: GitHubUser})
  | (AppActor & {installation?: GitHubAppInstallation})
  | (InstallationActor & {installation?: GitHubAppInstallation});

/** Counters and fixed diagnostic policy for one listener. */
export type ActorTelemetry = {
  /** Bounded actor counters for this listener. */
  readonly counters: Record<string, number>;
  /** Whether actor details may be logged. */
  readonly debug: boolean;
  /** Narrow diagnostic logger injected at listener creation. */
  readonly logger: {debug(line: string): void};
  /** Whether to exclude caller-provided correlation identifiers. */
  readonly protectedMode: boolean;
};

/** Correlation context attached to actor observations at adapter boundaries. */
export type ActorObservationContext = {
  /** Listener-local observation policy when running under a server. */
  telemetry?: ActorTelemetry;
  /** Request identifier copied from `x-request-id` or `x-correlation-id`. */
  requestId?: string;
};

/**
 * Parsed request actor with non-sensitive diagnostic context.
 *
 * Adapters use this value to observe whether a header parsed directly, fell
 * back to anonymous, or defaulted because no actor header was present.
 */
export type RequestActorParseResult = {
  /** Actor selected from the request headers. */
  actor: RequestActor;
  /** Header source that selected the actor. */
  source: 'default' | 'legacy-github-user' | 'legacy-simulacat-user' | 'preferred';
  /** Whether parsing used an explicit actor or fell back to anonymous. */
  outcome: 'default' | 'fallback' | 'parsed';
  /** Optional reason for fallback outcomes. */
  reason?: string;
};

/** Request-scoped actor context built once at a transport boundary. */
export type SimulacatRequestActor = {
  /** Actor selected from request headers before fixture-backed resolution. */
  actor: RequestActor;
  /** Full parse diagnostics used for observability counters. */
  parseResult: RequestActorParseResult;
  /** Optional request correlation context copied from supported headers. */
  observationContext?: ActorObservationContext;
};

/** Request-like object that may carry middleware-attached actor context. */
export type ActorContextCarrier = {
  /** Actor context attached at the transport boundary when middleware ran. */
  simulacatActor?: SimulacatRequestActor;
};

/** Resolved request actor after consulting the simulation store. */
export type ResolvedActorResult =
  | {
      /** Stable success discriminator for authenticated user actors. */
      kind: 'authenticated';
      /** Actor after fixture-backed resolution. */
      resolvedActor: ResolvedRequestActor;
      /** Authenticated GitHub user selected by the resolved actor. */
      user: GitHubUser;
    }
  | {
      /** Stable failure discriminator for non-user actors. */
      kind: 'unauthenticated';
      /** Actor after fixture-backed resolution. */
      resolvedActor: ResolvedRequestActor;
    };

/** Input accepted by `requireUserActor` after adapter normalization. */
export type RequireUserActorInput = {
  /** Transport that owns the actor-aware surface. */
  transport: 'graphql' | 'rest';
  /** Route or field name used in authentication-failure observations. */
  surface: string;
  /** Request actor context built at the transport boundary. */
  context: SimulacatRequestActor;
};

/** Successful authenticated-user actor selection. */
export type RequiredUserActor = {
  /** Resolved user actor selected for the request. */
  resolvedActor: ResolvedRequestActor;
  /** Seeded user row selected by the actor. */
  user: GitHubUser;
};

/** Failed authenticated-user actor selection. */
export type RequiredUserActorFailure = {
  /** Stable failure discriminator for protected surfaces. */
  failure: 'unauthenticated';
  /** Resolved actor that failed to authenticate as a user. */
  resolvedActor: ResolvedRequestActor;
};

/** Result returned by `requireUserActor` for protected actor-aware surfaces. */
export type RequireUserActorResult = RequiredUserActor | RequiredUserActorFailure;
