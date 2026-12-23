/**
 * @file Shared store action for validated issue and review comment creation.
 *
 * Both REST and direct dispatch reach this action. It checks current tables
 * before updating them so callers cannot bypass relationship checks with a
 * stale command.
 */
import {select, type AnyState, type Operation, type StoreUpdater, type TableOutput, type createThunks} from 'starfx';
import type {GitHubIssue, GitHubPullRequest, GitHubRepository, GitHubUser} from '../entities.ts';
import {CommentDomainError, validateComment, type CommentReadModel} from '../comment-domain.ts';
import {createCommentCommandSchema, type Comment, type CommentKind} from '../comments.ts';

/** Private per-dispatch result port on the original StarFX action envelope. */
export const commentResultPort: unique symbol = Symbol('commentResultPort');
/** Result of a shared comment creation attempt. */
export type CreateCommentResult =
  | {ok: true; comment: Comment}
  | {ok: false; error: CommentDomainError | {kind: 'write-failure' | 'unset-result'}};
/** Input accepted by the shared comment creation action. */
export type CreateCommentCommand = {kind: CommentKind; comment: Comment};
/** Internal per-dispatch result slot. */
export type CommentResultSlot = {result?: CreateCommentResult};
/** Original StarFX action envelope carrying one result slot. */
export type CommentResultEnvelope = {[commentResultPort]?: CommentResultSlot};
type Table<T extends AnyState, State extends AnyState> = Pick<TableOutput<T, State>, 'selectTableAsList'>;
type CommentTable<State extends AnyState> = Table<Comment, State> &
  Pick<TableOutput<Comment, State>, 'add' | 'selectById'>;
/** Store primitives and domain tables used by the creation action. */
export type CommentActionArgs<State extends AnyState> = {
  thunks: ReturnType<typeof createThunks>;
  update: (updater: StoreUpdater<State> | StoreUpdater<State>[]) => Operation<unknown>;
  issueComments: CommentTable<State>;
  reviewComments: CommentTable<State>;
  users: Table<GitHubUser, State>;
  repositories: Table<GitHubRepository, State>;
  issues: Table<GitHubIssue, State>;
  pullRequests: Table<GitHubPullRequest, State>;
};

/** Decode untrusted action payload without logging fixture content. */
const decodeComment = (payload: CreateCommentCommand): CreateCommentCommand | CommentDomainError => {
  const decoded = createCommentCommandSchema.safeParse(payload);
  return decoded.success ? decoded.data : new CommentDomainError('invalid-command', 'Invalid comment command');
};

/** Convert expected domain failures into an action result. */
const commentFailure = (
  model: CommentReadModel,
  kind: CommentKind,
  comment: Comment
): CommentDomainError | undefined => {
  try {
    validateComment(model, kind, comment);
  } catch (error) {
    if (error instanceof CommentDomainError) return error;
    throw error;
  }
};

/** Return a result and publish it to this dispatch's envelope port. */
const completeComment = (envelope: CommentResultEnvelope, result: CreateCommentResult): CreateCommentResult => {
  const port = envelope[commentResultPort];
  if (port) port.result = result;
  return result;
};

/** Report the persisted row or an infrastructure write failure. */
const finishComment = (envelope: CommentResultEnvelope, stored: Comment | undefined): CreateCommentResult =>
  completeComment(envelope, stored ? {ok: true, comment: stored} : {ok: false, error: {kind: 'write-failure'}});

/** Build a store action that validates and commits one comment.
 *
 * The action revalidates against current store tables because direct dispatch
 * bypasses the REST adapter and the target may change after adapter checks.
 * @param args Domain tables and store primitives.
 * @returns A typed creation action for dispatch.
 */
export const createCommentAction = <State extends AnyState>(args: CommentActionArgs<State>) =>
  args.thunks.create<CreateCommentCommand>('createComment', function* createComment(ctx, next) {
    // SAFETY: StarFX passes the original action envelope to each thunk context.
    const envelope = ctx.action as typeof ctx.action & CommentResultEnvelope;
    const decoded = decodeComment(ctx.payload);
    if (decoded instanceof CommentDomainError) return completeComment(envelope, {ok: false, error: decoded});
    const {kind, comment} = decoded;
    const table = kind === 'issue' ? args.issueComments : args.reviewComments;
    const id = String(comment.id);
    const existing = yield* select(table.selectById, {id});
    if (existing)
      return completeComment(envelope, {
        ok: false,
        error: new CommentDomainError('duplicate-id', 'Duplicate comment ID')
      });
    const model: CommentReadModel = {
      users: yield* select(args.users.selectTableAsList),
      repositories: yield* select(args.repositories.selectTableAsList),
      issues: yield* select(args.issues.selectTableAsList),
      pullRequests: yield* select(args.pullRequests.selectTableAsList),
      issueComments: yield* select(args.issueComments.selectTableAsList),
      reviewComments: yield* select(args.reviewComments.selectTableAsList)
    };
    const failure = commentFailure(model, kind, comment);
    if (failure) return completeComment(envelope, {ok: false, error: failure});
    yield* args.update(table.add({[id]: comment}));
    yield* next();
    const stored = yield* select(table.selectById, {id});
    return finishComment(envelope, stored);
  });
