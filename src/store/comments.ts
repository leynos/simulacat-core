/** @file Comment fixtures and shared store entity types. */
import {z} from 'zod';
import type {ExtendedSimulationStore} from './index.ts';
const positive = z.number().int().positive();
/** ISO timestamp restricted to precision supported by JavaScript Date. */
export const commentTimestamp = z.iso
  .datetime({offset: true})
  .refine((value) => !/\.\d{4}/.test(value), 'Comment timestamps support millisecond precision');
export const commentSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: positive,
  id: positive,
  body: z.string(),
  author: z.object({id: positive, login: z.string().min(1), type: z.string().min(1)}),
  createdAt: commentTimestamp,
  updatedAt: commentTimestamp,
  inReplyToId: positive.optional()
});
/** Stored issue or inline review comment. */
export type Comment = z.output<typeof commentSchema>;
/** Comment rows seeded into the shared store. */
export type CommentSeeds = {issueComments: readonly Comment[]; reviewComments: readonly Comment[]};
/** Comment family with an independent ID namespace. */
export type CommentKind = 'issue' | 'review';

/** Runtime validator for the shared comment creation action. */
export const createCommentCommandSchema = z.object({kind: z.enum(['issue', 'review']), comment: commentSchema});

/**
 * Read current rows, including direct store writes, and reserve IDs before
 * yielding to dispatch so concurrent requests cannot claim the same ID.
 * @param store Shared simulation store for one instance.
 * @returns Readers and a per-family ID allocator.
 */
export function commentAccess(store: ExtendedSimulationStore) {
  const reserved = {issue: 0, review: 0};
  const family = (kind: CommentKind) => {
    const state = store.store.getState();
    const table = kind === 'issue' ? store.schema.issueComments : store.schema.reviewComments;
    return table.selectTableAsList(state);
  };
  const reserveId = (kind: CommentKind) => {
    let highest = reserved[kind];
    for (const row of family(kind)) highest = Math.max(highest, row.id);
    const id = highest + 1;
    if (!Number.isSafeInteger(id)) throw new Error('Comment ID space exhausted');
    reserved[kind] = id;
    return id;
  };
  return {family, reserveId};
}
