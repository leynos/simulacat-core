/** @file Shared store action for validated issue and review comment creation. */
import {select, type AnyState, type Operation, type StoreUpdater, type TableOutput, type createThunks} from 'starfx';
import type {GitHubIssue, GitHubPullRequest, GitHubRepository, GitHubUser} from '../entities.ts';
import {CommentDomainError, validateComment, type CommentReadModel} from '../comment-domain.ts';
import {createCommentCommandSchema, type Comment, type CommentKind} from '../comments.ts';

/** Private command-local completion channel for adapters using StarFX dispatch. */
export const commentCompletion: unique symbol = Symbol('commentCompletion');
/** Result of a shared comment creation attempt. */
export type CreateCommentResult =
  | {ok: true; comment: Comment}
  | {ok: false; error: CommentDomainError | {kind: 'write-failure'}};
/** Input accepted by the shared comment creation action. */
export type CreateCommentCommand = {
  kind: CommentKind;
  comment: Comment;
  [commentCompletion]?: (result: CreateCommentResult) => void;
};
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

/** Return a result and notify this command's private completion callback. */
const completeComment = (
  command: CreateCommentCommand | null | undefined,
  result: CreateCommentResult
): CreateCommentResult => {
  command?.[commentCompletion]?.(result);
  return result;
};

/** Report the persisted row or an infrastructure write failure. */
const finishComment = (command: CreateCommentCommand, stored: Comment | undefined): CreateCommentResult =>
  completeComment(command, stored ? {ok: true, comment: stored} : {ok: false, error: {kind: 'write-failure'}});

/** Build a store action that validates and commits one comment.
 * @param args Domain tables and store primitives.
 * @returns A typed creation action for dispatch.
 */
export const createCommentAction = <State extends AnyState>(args: CommentActionArgs<State>) =>
  args.thunks.create<CreateCommentCommand>('createComment', function* createComment(ctx, next) {
    const decoded = decodeComment(ctx.payload);
    if (decoded instanceof CommentDomainError) return completeComment(ctx.payload, {ok: false, error: decoded});
    const {kind, comment} = decoded;
    const table = kind === 'issue' ? args.issueComments : args.reviewComments;
    const id = String(comment.id);
    const existing = yield* select(table.selectById, {id});
    if (existing)
      return completeComment(ctx.payload, {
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
    if (failure) return completeComment(ctx.payload, {ok: false, error: failure});
    yield* args.update(table.add({[id]: comment}));
    yield* next();
    const stored = yield* select(table.selectById, {id});
    return finishComment(ctx.payload, stored);
  });
