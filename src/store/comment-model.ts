/**
 * @file Read current comment-related entities from one simulation store.
 *
 * Domain validation uses this view to check references against a consistent set
 * of fixtures without depending on HTTP request objects.
 */
import type {ExtendedSimulationStore} from './index.ts';
import type {CommentReadModel} from './comment-domain.ts';

/** Build a domain read model from the current store state.
 * @param store Current simulation store.
 * @returns Current seeded entity rows.
 */
export const readCommentModel = (store: ExtendedSimulationStore): CommentReadModel => {
  const state = store.store.getState();
  return {
    users: store.schema.users.selectTableAsList(state),
    repositories: store.schema.repositories.selectTableAsList(state),
    issues: store.schema.issues.selectTableAsList(state),
    pullRequests: store.schema.pullRequests.selectTableAsList(state),
    issueComments: store.schema.issueComments.selectTableAsList(state),
    reviewComments: store.schema.reviewComments.selectTableAsList(state)
  };
};
