/**
 * @file Share canonical route templates between registration and safe diagnostics.
 *
 * REST handlers and the request observer use the same templates to label events
 * without exposing repository names or numeric identifiers.
 */

/** REST paths relative to the simulator's API root. */
export const commentRoutes = {
  issueSingle: '/repos/:owner/:repo/issues/comments/:id',
  issueList: '/repos/:owner/:repo/issues/:number/comments',
  reviewSingle: '/repos/:owner/:repo/pulls/comments/:id',
  reviewList: '/repos/:owner/:repo/pulls/:number/comments',
  reviewWrite: '/repos/:owner/:repo/pulls/:number/comments/:root/replies'
} as const;

/** Allowlisted metadata for a completed simulated REST request. */
export type RequestObservation = {
  /** One-based completion order within the current simulation. */
  readonly sequence: number;
  /** HTTP method used by the client. */
  readonly method: string;
  /** Public route template or the anonymous unmapped label. */
  readonly route: string;
  /** HTTP response status sent to the client. */
  readonly status: number;
};
