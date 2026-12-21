/** @file Bounded actor metrics and protected diagnostic records. */
import type {ActorTelemetry} from './types.ts';
import {actorResolutionOutcome} from './resolution-outcome.ts';
import type {RequestActor, ResolvedRequestActor, ActorObservationContext, RequestActorParseResult} from './types.ts';

/** Explicit compatibility sink for standalone actor helper callers. */
type ActorSink = {counters: Record<string, number>; shouldDebug: () => boolean};
const standaloneSink: ActorSink = {counters: {}, shouldDebug: () => isActorObservationEnabled()};

/** Select a listener sink or the process-local compatibility sink. */
const actorSink = (context?: ActorObservationContext): ActorSink => {
  const telemetry = context?.telemetry;
  return telemetry ? {counters: telemetry.counters, shouldDebug: () => telemetry.debug} : standaloneSink;
};

/**
 * Structured payload recorded for actor parsing and resolution diagnostics.
 *
 * The payload intentionally uses non-sensitive actor labels and stable outcome
 * strings so optional debug logs can be correlated with counter keys.
 */
type ActorObservation = {
  /** Event family, for example `rest-parse` or `graphql-authentication`. */
  event: string;
  /** Actor kind associated with the observation when one is available. */
  actorKind?: RequestActor['kind'];
  /** Stable outcome label such as `parsed`, `resolved`, or `failure`. */
  outcome?: string;
  /** Optional failure or fallback reason used in counter keys. */
  reason?: string;
  /** Non-sensitive actor label suitable for diagnostics. */
  actor?: string;
  /** Header source used by parse observations. */
  source?: string;
  /** Route or GraphQL field used by authentication-failure observations. */
  surface?: string;
  /** Optional request identifier used only in structured logs, not metrics. */
  requestId?: string;
};

/** Returns a stable, non-sensitive actor diagnostic label. */
const actorDiagnosticLabel = (actor: RequestActor | ResolvedRequestActor): string => {
  switch (actor.kind) {
    case 'anonymous': {
      return 'anonymous';
    }
    case 'user': {
      return `user:${actor.login}`;
    }
    case 'app': {
      return actor.appId === undefined ? `app:${actor.slug}` : `app:${actor.appId}`;
    }
    case 'installation': {
      return `installation:${actor.installationId}`;
    }
    default: {
      const exhaustive: never = actor;
      return JSON.stringify(exhaustive);
    }
  }
};

/** Checks whether actor diagnostic logging is enabled. */
const isActorObservationEnabled = (): boolean => {
  const {SIMULACAT_ACTOR_OBSERVABILITY: enabled} = process.env;
  return ['1', 'true'].includes(enabled ?? '');
};

/**
 * Allocate one listener's counters and capture its debug setting.
 * @param protectedMode Suppress correlation metadata and actor logs.
 * @param enabled Optional explicit setting for callers supplying their own policy.
 * @returns Listener-local counters and diagnostic settings.
 */
export function createActorTelemetry(protectedMode: boolean, enabled = isActorObservationEnabled()): ActorTelemetry {
  return {protectedMode, debug: !protectedMode && enabled, counters: {}};
}

/** Counts an actor event and logs it when enabled. */
const recordActorObservation = (observation: ActorObservation, context?: ActorObservationContext): void => {
  const counters = actorSink(context).counters;
  const key = [
    observation.event,
    observation.actorKind,
    observation.outcome,
    observation.source ?? '',
    observation.reason
  ]
    .filter((part) => part !== undefined)
    .join('.');
  counters[key] = (counters[key] ?? 0) + 1;

  debugActorObservation(observation, context);
};

/** Keep listener policy independent of subsequent environment changes. */
function debugActorObservation(observation: ActorObservation, context?: ActorObservationContext) {
  if (actorSink(context).shouldDebug()) {
    const correlation = context?.requestId ? {requestId: context.requestId} : {};
    console.debug(JSON.stringify({component: 'simulacat.actor', ...observation, ...correlation}));
  }
}

/**
 * Returns a snapshot of actor selection counters.
 *
 * `getActorObservabilityCounters` reassembles keys from the internal
 * `standaloneCounters` map so public keys drop placeholder empty
 * segments for absent source or reason values. Internal keys are expected to
 * follow event.actorKind.outcome.source.reasonParts order.
 *
 * @param telemetry Optional listener whose counters to read.
 * @returns Copy of the current actor observability counters.
 */
export const getActorObservabilityCounters = (telemetry?: ActorTelemetry): Readonly<Record<string, number>> => {
  return Object.fromEntries(
    Object.entries(telemetry?.counters ?? standaloneSink.counters).map(([key, value]) => {
      const [event = '', actorKind = '', outcome = '', source = '', ...reasonParts] = key.split('.');
      const publicKey = [event, actorKind, outcome, source || undefined, ...reasonParts]
        .filter((part) => part !== undefined)
        .join('.');
      return [publicKey, value];
    })
  );
};

/** Escapes a Prometheus text label value. */
const escapePrometheusLabel = (value: string): string => {
  return value.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`).replaceAll('\n', String.raw`\n`);
};

/**
 * Exports actor observation counters in Prometheus text exposition format.
 *
 * Labels are deliberately bounded to event, actor kind, outcome, source, and
 * reason; request ids and actor labels are emitted only in structured logs.
 *
 * @param telemetry Optional listener whose counters to render.
 * @returns Prometheus text exposition for current actor counters.
 */
export const getActorObservabilityMetrics = (telemetry?: ActorTelemetry): string => {
  const lines = [
    '# HELP simulacat_actor_observations_total Actor authentication observations.',
    '# TYPE simulacat_actor_observations_total counter'
  ];
  for (const [key, value] of Object.entries(telemetry?.counters ?? standaloneSink.counters).toSorted(
    ([left], [right]) => left.localeCompare(right)
  )) {
    const [event = '', actorKind = '', outcome = '', source = '', ...reasonParts] = key.split('.');
    const reason = reasonParts.join('.');
    const labels = [
      `event="${escapePrometheusLabel(event)}"`,
      `actor_kind="${escapePrometheusLabel(actorKind)}"`,
      `outcome="${escapePrometheusLabel(outcome)}"`,
      `source="${escapePrometheusLabel(source)}"`,
      `reason="${escapePrometheusLabel(reason)}"`
    ].join(',');
    lines.push(`simulacat_actor_observations_total{${labels}} ${value}`);
  }
  return `${lines.join('\n')}\n`;
};

/**
 * Clears actor observability counters for test isolation.
 *
 * Removes every process-local counter so subsequent tests start from a known
 * empty observation state.
 */
export const resetActorObservationCounters = (): void => {
  for (const key of Object.keys(standaloneSink.counters)) {
    delete standaloneSink.counters[key];
  }
};

/**
 * Records the final selected request actor for a transport adapter boundary.
 *
 * @param transport Adapter surface that selected the actor.
 * @param actor Resolved actor selected for the request.
 * @param context Optional request correlation context for structured logs.
 */
export const observeSelectedActor = (
  transport: 'graphql' | 'rest',
  actor: ResolvedRequestActor,
  context?: ActorObservationContext
): void => {
  recordActorObservation(
    {
      event: `${transport}-selected`,
      actorKind: actor.kind,
      outcome: 'selected',
      actor: actorDiagnosticLabel(actor)
    },
    context
  );
};

/**
 * Records request actor parse diagnostics for a transport adapter boundary.
 *
 * @param transport Adapter surface that parsed the request actor.
 * @param result Parsed actor result returned by `parseRequestActorWithDiagnostics`.
 * @param context Optional request correlation context for structured logs.
 */
export const observeParsedRequestActor = (
  transport: 'graphql' | 'rest',
  result: RequestActorParseResult,
  context?: ActorObservationContext
): void => {
  const observation: ActorObservation = {
    event: `${transport}-parse`,
    actorKind: result.actor.kind,
    outcome: result.outcome,
    source: result.source,
    actor: actorDiagnosticLabel(result.actor)
  };
  if (result.reason !== undefined) {
    observation.reason = result.reason;
  }
  recordActorObservation(observation, context);
};

/**
 * Records how a parsed request actor resolved against seeded store tables.
 *
 * @param transport Adapter surface that resolved the actor.
 * @param actor Parsed actor before fixture-backed resolution.
 * @param resolvedActor Actor after matching seeded users and installations.
 * @param context Optional request correlation context for structured logs.
 */
export const observeResolvedRequestActor = (
  transport: 'graphql' | 'rest',
  actor: RequestActor,
  resolvedActor: ResolvedRequestActor,
  context?: ActorObservationContext
): void => {
  const result = actorResolutionOutcome(actor, resolvedActor);
  const observation: ActorObservation = {
    event: `${transport}-resolution`,
    actorKind: actor.kind,
    outcome: result.outcome,
    actor: actorDiagnosticLabel(actor)
  };
  if (result.reason !== undefined) {
    observation.reason = result.reason;
  }
  recordActorObservation(observation, context);
};

/**
 * Records a 401 or GraphQL authentication failure for a protected surface.
 *
 * @param transport Adapter surface that rejected the request.
 * @param actor Resolved actor that failed to authenticate as a user.
 * @param surface Route or GraphQL field that required authentication.
 * @param context Optional request correlation context for structured logs.
 */
export const observeAuthenticationFailure = (
  transport: 'graphql' | 'rest',
  actor: ResolvedRequestActor,
  surface: string,
  context?: ActorObservationContext
): void => {
  recordActorObservation(
    {
      event: `${transport}-authentication`,
      actorKind: actor.kind,
      outcome: 'failure',
      reason: surface,
      surface,
      actor: actorDiagnosticLabel(actor)
    },
    context
  );
};
