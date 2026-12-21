/**
 * @file Validate comment relationships at the store seeding boundary.
 *
 * Store construction checks the effective fixture tables after overrides to
 * catch dangling references before the server accepts requests.
 */
import type {ExtendedSimulationStore} from './index.ts';
import type {GitHubStore} from './entities.ts';
import {validateCommentSeeds} from './comment-domain.ts';
import {commentSeedFamily, type CommentSeeds} from './comments.ts';

/** Validate seed relationships before constructing store tables.
 * @param initialState Parsed GitHub entities for the store.
 * @param comments Optional comment seed rows.
 * @param hasExtensions Defer relationship checks until replacement tables exist.
 * @throws ZodError if rows or identifiers are invalid.
 * @throws CommentDomainError if seeded relationships are invalid.
 */
export const validateInitialCommentSeeds = (
  initialState: GitHubStore | undefined,
  comments: CommentSeeds | undefined,
  hasExtensions: boolean
): void => {
  if (!comments) return;
  const issueComments = commentSeedFamily.parse(comments.issueComments);
  const reviewComments = commentSeedFamily.parse(comments.reviewComments);
  if (hasExtensions) return;
  const entities = initialState
    ? {
        users: initialState.users,
        repositories: initialState.repositories,
        issues: initialState.issues,
        pullRequests: initialState.pullRequests
      }
    : {users: [], repositories: [], issues: [], pullRequests: []};
  validateCommentSeeds({...entities, issueComments, reviewComments});
};

/** Check the effective tables once StarFX has materialized caller overrides.
 * @param schema Store schema after applying extensions.
 * @throws Error for inconsistent comment tables.
 */
export function validateExtendedCommentSeeds(schema: ExtendedSimulationStore['schema']): void {
  validateCommentSeeds({
    users: Object.values(schema.users.initialState),
    repositories: Object.values(schema.repositories.initialState),
    issues: Object.values(schema.issues.initialState),
    pullRequests: Object.values(schema.pullRequests.initialState),
    issueComments: commentSeedFamily.parse(Object.values(schema.issueComments.initialState)),
    reviewComments: commentSeedFamily.parse(Object.values(schema.reviewComments.initialState))
  });
}
