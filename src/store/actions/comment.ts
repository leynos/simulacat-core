/** @file Shared store action for adding one issue or review comment. */
import {select, type AnyState, type Operation, type StoreUpdater, type TableOutput, type createThunks} from 'starfx';
import {createCommentCommandSchema, type Comment, type CommentKind} from '../comments.ts';

/** Input accepted by the shared comment creation action. */
export type CreateCommentCommand = {kind: CommentKind; comment: Comment};
type Table<State extends AnyState> = Pick<TableOutput<Comment, State>, 'add' | 'selectById'>;
/** Store primitives used by the creation action. */
export type CommentActionArgs<State extends AnyState> = {
  thunks: ReturnType<typeof createThunks>;
  update: (updater: StoreUpdater<State> | StoreUpdater<State>[]) => Operation<unknown>;
  issueComments: Table<State>;
  reviewComments: Table<State>;
};

/** Build an action that commits a comment through the shared StarFX store.
 * @param args Comment tables and store primitives.
 * @returns A typed creation action for dispatch.
 */
export const createCommentAction = <State extends AnyState>(args: CommentActionArgs<State>) =>
  args.thunks.create<CreateCommentCommand>('createComment', function* createComment(ctx, next) {
    const {kind, comment} = createCommentCommandSchema.parse(ctx.payload);
    const table = kind === 'issue' ? args.issueComments : args.reviewComments;
    const id = String(comment.id);
    const existing = yield* select(table.selectById, {id});
    if (existing) throw new Error('Duplicate comment ID');
    yield* args.update(table.add({[id]: comment}));
    yield* next();
  });
