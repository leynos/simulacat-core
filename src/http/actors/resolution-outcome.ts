/**
 * @file Classify fixture-backed actor resolution for bounded diagnostics.
 *
 * The observability adapter uses this pure classifier to distinguish missing
 * fixtures from successful matches without logging raw credentials or changing
 * counters.
 */
import type {RequestActor, ResolvedRequestActor} from './types.ts';

/** Outcome and optional reason returned by actor resolution classifiers. */
type ResolutionOutcome = {
  /** Stable resolution outcome label such as `resolved` or `unresolved`. */
  outcome: string;
  /** Optional bounded reason label explaining unresolved outcomes. */
  reason?: string;
};

/** Classifies whether a user matched a seeded fixture. */
const userResolutionOutcome = (resolvedActor: ResolvedRequestActor): ResolutionOutcome => {
  return resolvedActor.kind === 'user' ? {outcome: 'resolved'} : {outcome: 'unresolved', reason: 'unknown-user'};
};

/** Reports whether an app actor resolved to a seeded installation. */
const hasResolvedAppInstallation = (resolvedActor: ResolvedRequestActor): boolean => {
  return resolvedActor.kind === 'app' && resolvedActor.installation !== undefined;
};

/** Classifies whether an app matched a seeded installation. */
const appResolutionOutcome = (resolvedActor: ResolvedRequestActor): ResolutionOutcome => {
  return hasResolvedAppInstallation(resolvedActor)
    ? {outcome: 'resolved'}
    : {outcome: 'unresolved', reason: 'unmatched-app'};
};

/** Reports whether an installation actor resolved to a seeded installation. */
const hasResolvedInstallation = (resolvedActor: ResolvedRequestActor): boolean => {
  return resolvedActor.kind === 'installation' && resolvedActor.installation !== undefined;
};

/** Classifies whether an installation matched a seeded fixture. */
const installationResolutionOutcome = (resolvedActor: ResolvedRequestActor): ResolutionOutcome => {
  return hasResolvedInstallation(resolvedActor)
    ? {outcome: 'resolved'}
    : {outcome: 'unresolved', reason: 'unmatched-installation'};
};

/**
 * Classifies the store-resolution outcome for a parsed request actor.
 *
 * @param actor Parsed actor before seeded fixture lookup.
 * @param resolvedActor Actor returned by `resolveRequestActor`.
 * @returns Stable outcome and optional reason labels for diagnostics.
 * @throws When a runtime actor has an unsupported kind.
 */
export const actorResolutionOutcome = (actor: RequestActor, resolvedActor: ResolvedRequestActor): ResolutionOutcome => {
  switch (actor.kind) {
    case 'anonymous': {
      return {outcome: 'anonymous'};
    }
    case 'user': {
      return userResolutionOutcome(resolvedActor);
    }
    case 'app': {
      return appResolutionOutcome(resolvedActor);
    }
    case 'installation': {
      return installationResolutionOutcome(resolvedActor);
    }
    default: {
      const exhaustive: never = actor;
      throw new Error(`Unsupported request actor kind: ${JSON.stringify(exhaustive)}`);
    }
  }
};
