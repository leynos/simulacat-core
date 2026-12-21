/**
 * @file Store-backed comment reads and per-family ID reservations.
 *
 * The operations adapter reserves identifiers before dispatch so concurrent
 * requests on a listener cannot select the same next identifier.
 */
import type {ExtendedSimulationStore} from './index.ts';
import type {Comment, CommentKind} from './comments.ts';

/** Read current rows and reserve distinct IDs in a single listener.
 * @param readRows Read the current rows for one comment family.
 * @returns Family reader and ID reservation command.
 */
export const commentAccessFromRows = (readRows: (kind: CommentKind) => readonly Comment[]) => {
  const reserved = {issue: 0, review: 0};
  const family = (kind: CommentKind) => readRows(kind);
  const reserveId = (kind: CommentKind) => {
    let highest = reserved[kind];
    for (const row of family(kind)) highest = Math.max(highest, row.id);
    const id = highest + 1;
    if (!Number.isSafeInteger(id)) throw new Error('Comment ID space exhausted');
    reserved[kind] = id;
    return id;
  };
  return {family, reserveId};
};

/** Adapt current StarFX table rows to a listener-local ID allocator.
 * @param store Shared simulation store for one instance.
 * @returns Family reader and ID reservation command.
 */
export const commentAccess = (store: ExtendedSimulationStore) =>
  commentAccessFromRows((kind) => {
    const state = store.store.getState();
    const table = kind === 'issue' ? store.schema.issueComments : store.schema.reviewComments;
    return table.selectTableAsList(state);
  });
