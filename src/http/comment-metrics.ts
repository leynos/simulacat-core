/** @file Listener-local counters for comment outcomes and observer isolation. */
import type {RequestObservation} from './comment-routes.ts';

/** Only fixed outcomes may reach the metrics endpoint. */
export type WriteOutcome = 'created' | 'refused' | 'before' | 'after';

/** Collect aggregate outcomes without retaining request or exception data.
 * @param observer Optional completion callback for this listener.
 * @returns Protected callback, outcome recorder and Prometheus text renderer.
 */
export function commentMetrics(observer?: (event: RequestObservation) => void) {
  const counts: Record<WriteOutcome, number> = {created: 0, refused: 0, before: 0, after: 0};
  let failures = 0;
  return {
    onRequest: observer
      ? (event: RequestObservation) => {
          try {
            observer(event);
          } catch {
            failures += 1;
          }
        }
      : undefined,
    record(outcome: WriteOutcome) {
      counts[outcome] += 1;
    },
    render() {
      const rows = Object.entries(counts).map(
        ([outcome, count]) => `simulacat_comment_writes_total{outcome="${outcome}"} ${count}`
      );
      return [
        '# HELP simulacat_comment_writes_total Completed comment POST handlers by storage outcome.',
        '# TYPE simulacat_comment_writes_total counter',
        ...rows,
        '# HELP simulacat_observer_failures_total Synchronous observation callback failures.',
        '# TYPE simulacat_observer_failures_total counter',
        `simulacat_observer_failures_total ${failures}`,
        ''
      ].join('\n');
    }
  };
}
