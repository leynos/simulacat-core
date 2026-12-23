/**
 * @file Listener-local counters for comment outcomes and observer isolation.
 *
 * The REST adapter records fixed outcome labels on response completion so the
 * metrics endpoint never needs comment text or request paths.
 */
import type {CommentKind} from '../store/comments.ts';
import type {RequestObservation} from './comment-routes.ts';

/** Only fixed outcomes may reach the metrics endpoint. */
export type WriteOutcome = 'created' | 'refused' | 'before' | 'after' | 'conflict' | 'write-failure';

/** Keep injected statuses distinct from validation failures. */
function category(outcome: WriteOutcome, status: number) {
  if (outcome !== 'refused') return outcome;
  switch (status) {
    case 401: {
      return 'unauthenticated';
    }
    case 404: {
      return 'not-found';
    }
    case 422: {
      return 'validation';
    }
    default: {
      return 'refused';
    }
  }
}

/** Allocate independent fixed label sets for each family. */
const emptyCounts = () => ({
  created: 0,
  refused: 0,
  before: 0,
  after: 0,
  conflict: 0,
  'write-failure': 0,
  unauthenticated: 0,
  'not-found': 0,
  validation: 0
});

/** Collect aggregate outcomes without retaining request or exception data.
 * @param observer Optional completion callback for this listener.
 * @returns Protected callback, outcome recorder and Prometheus text renderer.
 */
export function commentMetrics(observer?: (event: RequestObservation) => void) {
  const counts = {issue: emptyCounts(), review: emptyCounts()};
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
    record(kind: CommentKind, outcome: WriteOutcome, status: number) {
      counts[kind][category(outcome, status)] += 1;
    },
    render() {
      const rows = Object.entries(counts).flatMap(([family, outcomes]) =>
        Object.entries(outcomes).map(
          ([outcome, count]) => `simulacat_comment_writes_total{family="${family}",outcome="${outcome}"} ${count}`
        )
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
