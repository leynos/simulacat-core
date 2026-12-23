/**
 * @file Dispatch shared comment commands through a typed per-action result port.
 *
 * The write adapter waits for the action to report its own outcome. A completed
 * dispatch alone cannot establish that this command stored a new row.
 */
import {
  commentResultPort,
  type CreateCommentCommand,
  type CreateCommentResult,
  type CommentResultSlot
} from './actions/comment.ts';
import {dispatchWrite} from './actions/dispatch.ts';
import type {ExtendedSimulationStore} from './index.ts';

/** Dispatch a comment command and return its typed outcome.
 * StarFX dispatch returns no thunk result. The original action envelope
 * carries the outcome so a competing identical row cannot imply success.
 * @param store Simulation store owning the comment action.
 * @param command Validated comment creation command.
 * @returns Stored row or a domain/infrastructure failure.
 */
export const dispatchComment = async (
  store: ExtendedSimulationStore,
  command: CreateCommentCommand
): Promise<CreateCommentResult> => {
  const action = store.actions.createComment(command);
  const port: CommentResultSlot = {};
  Object.defineProperty(action, commentResultPort, {value: port});
  await dispatchWrite(store.store, action);
  return port.result ?? {ok: false, error: {kind: 'unset-result'}};
};
