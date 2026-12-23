/**
 * @file Parse actor headers and resolve identities against seeded fixtures.
 *
 * The context builder uses these rules to interpret preferred and legacy
 * headers consistently. Resolution connects the selected principal to users and
 * installations in the simulation.
 */
import type {GitHubAppInstallation, GitHubUser} from '../../store/entities.ts';
import {
  requestActorHeader,
  legacySimulacatUserHeader,
  legacyGitHubUserHeader,
  type HeaderReader,
  type RequestActor,
  type ResolvedRequestActor,
  type UserActor,
  type AppActor,
  type InstallationActor,
  type RequestActorParseResult
} from './types.ts';

/**
 * Matches canonical positive integer text without leading zeroes.
 *
 * Used when parsing numeric app and installation identifiers where `007`
 * must not be treated as the number `7`.
 */
const positiveIntegerPattern = /^[1-9]\d*$/;

/**
 * Matches integer-shaped text, including non-positive and leading-zero input.
 *
 * App identifiers use this broader shape to reject invalid integer-like input
 * instead of silently treating it as an app slug.
 */
const integerPattern = /^-?\d+$/;

/** Parses positive safe integer text without leading zeroes. */
const parsePositiveInteger = (input: string): number | undefined => {
  if (!positiveIntegerPattern.test(input)) return undefined;
  const value = Number(input);
  return Number.isSafeInteger(value) ? value : undefined;
};

/** Parses a numeric app id or non-numeric app slug. */
const parseAppActor = (rawIdentifier: string): RequestActor | undefined => {
  const appId = parsePositiveInteger(rawIdentifier);
  if (appId !== undefined) return {kind: 'app', appId};
  // Integer-shaped identifiers such as 007, 0, and -1 are invalid app ids, not slugs.
  return integerPattern.test(rawIdentifier) ? undefined : {kind: 'app', slug: rawIdentifier};
};

/** Parses a positive installation identifier. */
const parseInstallationActor = (rawIdentifier: string): RequestActor | undefined => {
  const installationId = parsePositiveInteger(rawIdentifier);
  return installationId === undefined ? undefined : {kind: 'installation', installationId};
};

/**
 * The two string parts extracted from a kinded actor header value.
 *
 * Produced by `parseActorHeaderValue` and consumed exclusively by
 * `parseKindedActor` to keep string-argument density within threshold.
 */
type SplitHeaderValue = {
  /** Actor kind string extracted from the header (e.g. 'user', 'app'). */
  kind: string;
  /** Raw identifier portion following the colon separator. */
  rawIdentifier: string;
};

/** Dispatches actor parsing by header kind. */
const parseKindedActor = ({kind, rawIdentifier}: SplitHeaderValue): RequestActor | undefined => {
  switch (kind) {
    case 'user': {
      return {kind: 'user', login: rawIdentifier};
    }
    case 'app': {
      return parseAppActor(rawIdentifier);
    }
    case 'installation': {
      return parseInstallationActor(rawIdentifier);
    }
    default: {
      return undefined;
    }
  }
};

/**
 * Parses a single actor header value into a request actor.
 *
 * Trims the value; returns the anonymous actor for an empty string or the
 * literal `anonymous`; returns undefined for an unknown kind, a missing
 * separator, or an empty identifier; delegates per-kind parsing to private
 * helpers.
 *
 * @param headerValue Raw actor header value.
 * @returns Parsed actor, or undefined when the header is invalid.
 */
export const parseActorHeaderValue = (headerValue: string): RequestActor | undefined => {
  const value = headerValue.trim();
  if (!value || value === 'anonymous') {
    return {kind: 'anonymous'};
  }

  const separatorIndex = value.indexOf(':');
  if (separatorIndex === -1) {
    return undefined;
  }

  const kind = value.slice(0, separatorIndex);
  const rawIdentifier = value.slice(separatorIndex + 1).trim();
  if (!rawIdentifier) {
    return undefined;
  }

  return parseKindedActor({kind, rawIdentifier});
};

/**
 * Selects the request actor from preferred and legacy actor headers.
 *
 * Prefers the `x-simulacat-actor` header, falling back to anonymous on parse
 * failure. Otherwise reads `x-simulacat-user` then `x-github-user` as
 * compatibility aliases, and defaults to anonymous when neither is present.
 *
 * @param headers Transport-neutral header reader.
 * @returns Selected request actor.
 */
export const parseRequestActor = (headers: HeaderReader): RequestActor => {
  return parseRequestActorWithDiagnostics(headers).actor;
};

/** Discriminates the two legacy login header sources. */
type LegacyHeaderSource = 'legacy-simulacat-user' | 'legacy-github-user';

/** Parses the preferred actor header with fallback diagnostics. */
const parsePreferredActorHeader = (actorHeader: string): RequestActorParseResult => {
  const actor = parseActorHeaderValue(actorHeader);
  return actor
    ? {actor, source: 'preferred', outcome: 'parsed'}
    : {
        actor: {kind: 'anonymous'},
        source: 'preferred',
        outcome: 'fallback',
        reason: 'invalid-preferred-header'
      };
};

/** Parses a legacy login header with fallback diagnostics. */
const parseLegacyLoginHeader = (headerValue: string, source: LegacyHeaderSource): RequestActorParseResult => {
  const login = headerValue.trim();
  return login
    ? {actor: {kind: 'user', login}, source, outcome: 'parsed'}
    : {actor: {kind: 'anonymous'}, source, outcome: 'fallback', reason: 'blank-legacy-header'};
};

/**
 * Selects the request actor and returns parse diagnostics for adapters.
 *
 * This is a pure helper: it records no metrics and emits no logs. REST and
 * GraphQL adapters use the diagnostic result to observe parse outcomes at the
 * transport boundary.
 *
 * @param headers Header reader shim supplied by a transport adapter.
 * @returns The selected actor plus source, outcome, and fallback reason.
 */
export const parseRequestActorWithDiagnostics = (headers: HeaderReader): RequestActorParseResult => {
  const actorHeader = headers.get(requestActorHeader);
  if (actorHeader !== null && actorHeader !== undefined) {
    return parsePreferredActorHeader(actorHeader);
  }

  const simulacatLogin = headers.get(legacySimulacatUserHeader);
  if (simulacatLogin !== null && simulacatLogin !== undefined) {
    return parseLegacyLoginHeader(simulacatLogin, 'legacy-simulacat-user');
  }

  const githubLogin = headers.get(legacyGitHubUserHeader);
  if (githubLogin !== null && githubLogin !== undefined) {
    return parseLegacyLoginHeader(githubLogin, 'legacy-github-user');
  }

  return {actor: {kind: 'anonymous'}, source: 'default', outcome: 'default'};
};

/** Looks up a user actor in seeded users. */
const resolveUserActor = (actor: UserActor, users: readonly GitHubUser[]): ResolvedRequestActor => {
  const user = users.find((candidate) => candidate.login === actor.login);
  return user ? {...actor, user} : {kind: 'anonymous'};
};

/** Finds the installation for an app id or slug. */
const findInstallationForApp = (
  actor: AppActor,
  installations: readonly GitHubAppInstallation[]
): GitHubAppInstallation | undefined => {
  if (actor.appId !== undefined) {
    return installations.find((candidate) => candidate.app_id === actor.appId);
  }

  return installations.find((candidate) => candidate.app_slug === actor.slug);
};

/** Enriches an app actor with a seeded installation. */
const resolveAppActor = (actor: AppActor, installations: readonly GitHubAppInstallation[]): ResolvedRequestActor => {
  const installation = findInstallationForApp(actor, installations);
  return installation ? {...actor, installation} : actor;
};

/** Enriches an installation actor with a seeded installation. */
const resolveInstallationActor = (
  actor: InstallationActor,
  installations: readonly GitHubAppInstallation[]
): ResolvedRequestActor => {
  const installation = installations.find((candidate) => candidate.id === actor.installationId);
  return installation ? {...actor, installation} : actor;
};

/**
 * Enriches a parsed actor against seeded users and installations tables.
 *
 * Unknown user actors collapse to anonymous. App and installation actors are
 * enriched with the matching installation record when one is found.
 *
 * @param actor Parsed request actor.
 * @param input Seeded users and installations.
 * @returns Actor enriched by seeded fixtures where available.
 * @throws When a runtime actor has an unsupported kind.
 */
export const resolveRequestActor = (
  actor: RequestActor,
  input: {
    users: readonly GitHubUser[];
    installations: readonly GitHubAppInstallation[];
  }
): ResolvedRequestActor => {
  switch (actor.kind) {
    case 'anonymous': {
      return actor;
    }
    case 'user': {
      return resolveUserActor(actor, input.users);
    }
    case 'app': {
      return resolveAppActor(actor, input.installations);
    }
    case 'installation': {
      return resolveInstallationActor(actor, input.installations);
    }
    default: {
      const exhaustive: never = actor;
      throw new Error(`Unsupported request actor kind: ${JSON.stringify(exhaustive)}`);
    }
  }
};
