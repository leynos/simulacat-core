/** @file Private successful-write receipts for HTTP-origin StarFX actions. */
import type {Comment} from './comments.ts';

// StarFX dispatch resolves even when a thunk returns a domain failure. Only
// opted-in HTTP commands get a receipt, so direct writes retain no state here.
const receipts = new WeakMap<Comment, {stored?: Comment}>();

/** Register an HTTP command for success verification.
 * @param command Exact comment object submitted to the shared action.
 */
export const beginCommentReceipt = (command: Comment): void => {
  receipts.set(command, {});
};

/** Record the stored row only for a registered HTTP command.
 * @param command Original comment object submitted to the action.
 * @param stored Row selected from the store after the update.
 */
export const recordCommentReceipt = (command: Comment, stored: Comment): void => {
  const receipt = receipts.get(command);
  if (receipt) receipt.stored = stored;
};

/** Consume and verify a successful receipt against the current row.
 * @param command Original comment object submitted to the action.
 * @param stored Current row selected after dispatch.
 * @returns Whether the current row is the one written by this command.
 */
export const consumeCommentReceipt = (command: Comment, stored: Comment | undefined): boolean => {
  const receipt = receipts.get(command);
  receipts.delete(command);
  return receipt?.stored !== undefined && receipt.stored === stored;
};
