/**
 * @file Compatibility telemetry for standalone actor helper callers.
 *
 * Public helpers without a listener retain process-local counters and the
 * historical environment-driven debug policy. Listener telemetry never uses
 * this facade.
 */
import type {ActorTelemetry} from './types.ts';

const counters: Record<string, number> = {};

/** Preserve process-local counters and ambient logging for legacy helpers. */
export const legacyTelemetry: ActorTelemetry = {
  counters,
  protectedMode: false,
  get debug() {
    const enabled = process.env['SIMULACAT_ACTOR_OBSERVABILITY'];
    return enabled === '1' || enabled === 'true';
  },
  logger: {debug: (line) => console.debug(line)}
};

/** Clear only the legacy process-local counters for test isolation. */
export const resetActorObservationCounters = (): void => {
  for (const key of Object.keys(counters)) delete counters[key];
};
