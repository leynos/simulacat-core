/** @file Comment fixtures and shared store entity types. */
import {z} from 'zod';
import type {ExtendedSimulationStore} from './index.ts';
const positive = z.number().int().positive();
export const commentSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: positive,
  id: positive,
  body: z.string(),
  author: z.object({id: positive, login: z.string().min(1), type: z.string().min(1)}),
  createdAt: z.iso.datetime({offset: true}),
  updatedAt: z.iso.datetime({offset: true}),
  inReplyToId: positive.optional()
});
const rule = z.object({
  method: z.literal('POST'),
  path: z.string().startsWith('/'),
  times: positive,
  status: z.number().int().min(400).max(599),
  phase: z.enum(['before', 'after'])
});
const bearerUserSchema = z.object({token: z.string().min(1), login: z.string().min(1)});
const seeds = z
  .array(commentSchema)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, 'Duplicate comment ID')
  .refine((rows) => rows.every((row) => row.id < Number.MAX_SAFE_INTEGER), 'Comment ID space exhausted');
export const commentsSchema = z.object({
  canonicalOwnership: z.boolean().default(false),
  issueComments: seeds.default([]),
  reviewComments: seeds.default([]),
  bearerUsers: z.array(bearerUserSchema).default([]),
  faults: z.array(rule).default([]),
  now: z.iso.datetime({offset: true}).optional()
});
/** Input fixtures and controls for one comment simulation. */
export type CommentsOptions = z.input<typeof commentsSchema>;

/** Stored issue or inline review comment. */
export type Comment = z.output<typeof commentSchema>;
/** Validated comments input for a single server. */
export type ParsedCommentsOptions = z.output<typeof commentsSchema>;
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
