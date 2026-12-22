/**
 * @file Comment fixtures and shared store entity types.
 *
 * Store construction and the creation action use these schemas to reject
 * malformed rows before checking relationships against other entities.
 */
import {z} from 'zod';
const positive = z.number().int().positive();
/** Comment instants have millisecond precision for ordering and strict since filters. */
export const commentTimestamp = z.iso
  .datetime({offset: true})
  .refine((value) => !/\.\d{4}/.test(value), 'Comment timestamps support millisecond precision');
export const commentSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  number: positive,
  id: positive,
  body: z.string().min(1),
  author: z.object({id: positive, login: z.string().min(1), type: z.string().min(1)}),
  createdAt: commentTimestamp,
  updatedAt: commentTimestamp,
  inReplyToId: positive.optional()
});
/** Reuse the stored body contract before allocating an ID or spending a fault. */
export const commentBodySchema = commentSchema.pick({body: true});
/** A single comment family with unique IDs and room for another write. */
export const commentSeedFamily = z
  .array(commentSchema)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, 'Duplicate comment ID')
  .refine((rows) => rows.every((row) => row.id < Number.MAX_SAFE_INTEGER), 'Comment ID space exhausted');

/** Stored issue or inline review comment. */
export type Comment = z.output<typeof commentSchema>;
/** Comment rows seeded into the shared store. */
export type CommentSeeds = {issueComments: readonly Comment[]; reviewComments: readonly Comment[]};
/** Comment family with an independent ID namespace. */
export type CommentKind = 'issue' | 'review';

/** Runtime validator for the shared comment creation action. */
export const createCommentCommandSchema = z.object({kind: z.enum(['issue', 'review']), comment: commentSchema});
