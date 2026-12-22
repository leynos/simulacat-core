/**
 * @file Render bounded actor counters as Prometheus text.
 *
 * The metrics endpoint passes a listener sink. Standalone callers omit it and
 * read the compatibility sink; neither path includes actor labels or IDs.
 */
import type {ActorTelemetry} from './types.ts';
import {legacyTelemetry} from './legacy-telemetry.ts';

/** Escape one Prometheus label value. */
const escapeLabel = (value: string): string =>
  value.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`).replaceAll('\n', String.raw`\n`);

/** Render the current actor observations from one explicit or legacy sink.
 * @param telemetry Optional listener whose counters to render.
 * @returns Prometheus text exposition for current actor counters.
 */
export const getActorObservabilityMetrics = (telemetry?: ActorTelemetry): string => {
  const lines = [
    '# HELP simulacat_actor_observations_total Actor authentication observations.',
    '# TYPE simulacat_actor_observations_total counter'
  ];
  for (const [key, value] of Object.entries((telemetry ?? legacyTelemetry).counters).toSorted(([left], [right]) =>
    left.localeCompare(right)
  )) {
    const [event = '', actorKind = '', outcome = '', source = '', ...reasonParts] = key.split('.');
    const labels = [
      `event="${escapeLabel(event)}"`,
      `actor_kind="${escapeLabel(actorKind)}"`,
      `outcome="${escapeLabel(outcome)}"`,
      `source="${escapeLabel(source)}"`,
      `reason="${escapeLabel(reasonParts.join('.'))}"`
    ].join(',');
    lines.push(`simulacat_actor_observations_total{${labels}} ${value}`);
  }
  return `${lines.join('\n')}\n`;
};
