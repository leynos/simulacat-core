/** @file Transport and test-control options for opt-in comment routes. */
import {z} from 'zod';
import {commentSchema, commentTimestamp} from '../store/comments.ts';

const positive = z.number().int().positive();
const nonempty = z.string().min(1);
const path = z.string().startsWith('/');
const status = z.number().int().min(400).max(599);
const bearerUser = z.object({token: nonempty, login: nonempty});
const faultRule = z.object({
  method: z.literal('POST'),
  path,
  times: positive,
  status,
  phase: z.enum(['before', 'after'])
});
const seeds = z
  .array(commentSchema)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, 'Duplicate comment ID')
  .refine((rows) => rows.every((row) => row.id < Number.MAX_SAFE_INTEGER), 'Comment ID space exhausted');

/** Runtime schema for comment fixtures and HTTP simulation controls. */
export const commentsSchema = z.object({
  canonicalOwnership: z.boolean().default(false),
  issueComments: seeds.default([]),
  reviewComments: seeds.default([]),
  bearerUsers: z.array(bearerUser).default([]),
  faults: z.array(faultRule).default([]),
  now: commentTimestamp.optional()
});
/** Input fixtures and controls for one comment simulation. */
export type CommentsOptions = z.input<typeof commentsSchema>;
/** Validated options for one comment simulation. */
export type ParsedCommentsOptions = z.output<typeof commentsSchema>;
