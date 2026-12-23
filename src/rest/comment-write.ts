/**
 * @file Validate one comment write and order injected faults around persistence.
 *
 * The route handler supplies a write port and fault selector. Keeping their
 * order explicit lets callers distinguish a refused write from a lost response
 * after storage.
 */
import type {Comment, CommentKind} from '../store/comments.ts';
import {CommentDomainError} from '../store/comment-domain.ts';
import type {commentOperations} from '../store/comment-operations.ts';
import type {createFaultTaker} from './comment-faults.ts';

type WriteCommand = {
  draft: Omit<Comment, 'id'>;
  kind: CommentKind;
  path: string;
};
type WritePort = Pick<ReturnType<typeof commentOperations>, 'validate' | 'append'> & {
  takeFault: ReturnType<typeof createFaultTaker>;
};
export type Outcome =
  | {outcome: 'created'; item: Comment}
  | {outcome: 'before' | 'after'; fault: {status: number}}
  | {outcome: 'refused'; reason: 'authentication' | 'validation' | 'missing'}
  | {outcome: 'conflict' | 'write-failure'};

/** Classify refusals without retaining any user-supplied field. */
function rejectedWrite(error: CommentDomainError | {kind: 'write-failure' | 'unset-result'}): Outcome {
  if (!(error instanceof CommentDomainError)) return {outcome: 'write-failure'};
  if (error.reason === 'duplicate-id') return {outcome: 'conflict'};
  if (error.reason === 'unknown-author') return {outcome: 'refused', reason: 'authentication'};
  if (error.reason === 'invalid-command') return {outcome: 'refused', reason: 'validation'};
  return {outcome: 'refused', reason: 'missing'};
}

/** Keep expected relationship refusals separate from unexpected storage errors. */
function refusal(port: WritePort, {kind, draft}: WriteCommand): Outcome | undefined {
  try {
    port.validate(kind, draft);
  } catch (error) {
    if (!(error instanceof CommentDomainError)) throw error;
    return rejectedWrite(error);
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
  const fault = port.takeFault('POST', path);
  if (fault?.phase === 'before') return {outcome: 'before', fault: {status: fault.status}};
  const result = await port.append(kind, draft);
  if (!result.ok) return rejectedWrite(result.error);
  if (fault) return {outcome: 'after', fault: {status: fault.status}};
  return {outcome: 'created', item: result.comment};
}
