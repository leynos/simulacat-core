/** @file Validate one comment write and order injected faults around persistence. */
import type {Comment, CommentKind} from '../store/comments.ts';
import {CommentDomainError} from '../store/comment-domain.ts';
import type {commentOperations} from '../store/comment-operations.ts';
import type {createFaultSelector} from './comment-faults.ts';

type WriteCommand = {
  draft: Omit<Comment, 'id'>;
  kind: CommentKind;
  path: string;
};
type WritePort = Pick<ReturnType<typeof commentOperations>, 'validate' | 'append'> & {
  selectFault: ReturnType<typeof createFaultSelector>;
};
type Outcome =
  | {outcome: 'created'; item: Comment}
  | {outcome: 'before' | 'after' | 'refused' | 'conflict'; status: number; message: string};

/** Keep expected relationship refusals separate from unexpected storage errors. */
function refusal(port: WritePort, {kind, draft}: WriteCommand): Outcome | undefined {
  try {
    port.validate(kind, draft);
  } catch (error) {
    if (!(error instanceof CommentDomainError)) throw error;
    return {outcome: 'refused', status: error.reason === 'unknown-author' ? 401 : 404, message: 'Not Found'};
  }
}

/** Consume at most one fault after validation and confirm the stored row.
 * @param port Listener-specific persistence and failure controls.
 * @param command Comment write without an allocated ID.
 * @returns A classified outcome for the HTTP adapter and metrics.
 * @throws Error when an unexpected store operation fails.
 */
export async function commitComment(port: WritePort, command: WriteCommand): Promise<Outcome> {
  const {kind, draft, path} = command;
  const rejected = refusal(port, command);
  if (rejected) return rejected;
  const fault = port.selectFault('POST', path);
  if (fault?.phase === 'before') return {outcome: 'before', status: fault.status, message: 'Simulated failure'};
  const item = await port.append(kind, draft);
  if (!item) return {outcome: 'conflict', status: 409, message: 'Comment write failed'};
  if (fault) return {outcome: 'after', status: fault.status, message: 'Simulated failure'};
  return {outcome: 'created', item};
}
