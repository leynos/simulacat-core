/**
 * @file Adapt StarFX tables and completion events to comment operations.
 *
 * REST handlers use these operations to query and append rows. The adapter
 * confirms persistence before reporting success to a client.
 */
import type {CreateCommentResult} from './actions/comment.ts';
import {dispatchComment} from './comment-dispatch.ts';
import {hasCommentTarget, sameDiscussion, resolveReplyRoot, validateComment} from './comment-domain.ts';
import {selectCommentPage, type CommentPageQuery} from './comment-query.ts';
import {commentAccess} from './comment-repository.ts';
import type {ExtendedSimulationStore} from './index.ts';
import type {Comment, CommentKind} from './comments.ts';

type Target = CommentPageQuery['target'];
type Draft = Omit<Comment, 'id'>;

/** Check the ID against both repository coordinates before disclosing a row. */
function ownedComment(row: Comment | undefined, owner: string, repo: string) {
  if (row?.owner !== owner) return;
  return row.repo === repo ? row : undefined;
}

/** Bind only the tables needed for a discussion lookup to one snapshot. */
function queries(store: ExtendedSimulationStore, kind: CommentKind) {
  const {schema} = store;
  const state = store.store.getState();
  const repositories = schema.repositories.selectTableAsList(state);
  const pullRequests = schema.pullRequests.selectTableAsList(state);
  const issues = kind === 'issue' ? schema.issues.selectTableAsList(state) : [];
  const model = {repositories, pullRequests, issues};
  const table = kind === 'issue' ? schema.issueComments : schema.reviewComments;
  return {
    hasTarget: (target: Target) => hasCommentTarget(model, kind, target),
    isPullRequest: (target: Target) => pullRequests.some((row) => sameDiscussion(row, target)),
    root: (target: Target, id: number) =>
      resolveReplyRoot({reviewComments: schema.reviewComments.selectTableAsList(state)}, target, id),
    page: (query: CommentPageQuery) =>
      selectCommentPage(
        table.selectTableAsList(state).map((row) => ({row, updatedMs: Date.parse(row.updatedAt)})),
        query
      ),
    single(owner: string, repo: string, id: number | undefined) {
      if (id === undefined) return;
      const exists = repositories.some((row) => row.owner === owner && row.name === repo);
      if (!exists) return;
      return ownedComment(table.selectById(state, {id}), owner, repo);
    }
  };
}

/** Verify a dispatched result against the current row identity. */
async function persist(
  store: ExtendedSimulationStore,
  kind: CommentKind,
  comment: Comment
): Promise<CreateCommentResult> {
  const result = await dispatchComment(store, {kind, comment});
  if (!result.ok) return result;
  const saved = queries(store, kind).single(comment.owner, comment.repo, comment.id);
  return saved === result.comment ? result : {ok: false, error: {kind: 'write-failure'}};
}

/** Build independent query and command capabilities for one simulation.
 * @param store Listener-owned store and registered actions.
 * @returns Discussion readers and a write operation with a private ID allocator.
 */
export function commentOperations(store: ExtendedSimulationStore) {
  const {reserveId} = commentAccess(store);
  return {
    queries: (kind: CommentKind) => queries(store, kind),
    validate(kind: CommentKind, draft: Draft) {
      const {schema} = store;
      const state = store.store.getState();
      validateComment(
        {
          repositories: schema.repositories.selectTableAsList(state),
          users: schema.users.selectTableAsList(state),
          pullRequests: schema.pullRequests.selectTableAsList(state),
          issues: kind === 'issue' ? schema.issues.selectTableAsList(state) : [],
          reviewComments: kind === 'review' ? schema.reviewComments.selectTableAsList(state) : []
        },
        kind,
        draft
      );
    },
    append: (kind: CommentKind, draft: Draft) => persist(store, kind, {...draft, id: reserveId(kind)})
  };
}
