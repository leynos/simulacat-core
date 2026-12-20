/** @file Domain rules for seeded and newly created GitHub comments. */
import type {GitHubIssue, GitHubPullRequest, GitHubRepository, GitHubUser} from './entities.ts';
import type {Comment, CommentKind} from './comments.ts';

/** Read model required to validate comment relationships. */
export type CommentReadModel = {
  users: readonly GitHubUser[];
  repositories: readonly GitHubRepository[];
  issues: readonly GitHubIssue[];
  pullRequests: readonly GitHubPullRequest[];
  issueComments: readonly Comment[];
  reviewComments: readonly Comment[];
};

/** Domain error raised when a comment violates seeded relationship rules. */
export class CommentDomainError extends Error {
  /** Stable reason used by adapters to select a response status. */
  readonly reason:
    | 'unknown-target'
    | 'unknown-author'
    | 'unknown-root'
    | 'invalid-root'
    | 'duplicate-id'
    | 'invalid-command';

  /** Construct a comment domain error from a stable reason and message. */
  constructor(reason: CommentDomainError['reason'], message: string) {
    super(message);
    this.name = 'CommentDomainError';
    this.reason = reason;
  }
}

/** Compare comment discussion coordinates independently of ID namespace.
 * @param item First discussion coordinates.
 * @param target Other discussion coordinates.
 * @returns Whether coordinates match.
 */
export const sameDiscussion = (
  item: Pick<Comment, 'owner' | 'repo' | 'number'>,
  target: Pick<Comment, 'owner' | 'repo' | 'number'>
): boolean => item.owner === target.owner && item.repo === target.repo && item.number === target.number;

/** Return whether a seeded repository owns the target discussion.
 * @param model Current seeded entities.
 * @param kind Comment family.
 * @param target Discussion coordinates.
 * @returns Whether the target exists.
 */
export const hasCommentTarget = (
  model: CommentReadModel,
  kind: CommentKind,
  target: Pick<Comment, 'owner' | 'repo' | 'number'>
): boolean => {
  const repository = model.repositories.some((row) => row.owner === target.owner && row.name === target.repo);
  if (!repository) return false;
  const pull = model.pullRequests.some((row) => sameDiscussion(row, target));
  if (kind === 'review') return pull;
  return pull || model.issues.some((row) => sameDiscussion(row, target));
};

/** Resolve a nested reply to its top-level root in the same discussion.
 * @param model Current seeded entities.
 * @param target Discussion coordinates.
 * @param id Posted parent comment identifier.
 * @returns Top-level root identifier, if present.
 */
export const resolveReplyRoot = (
  model: CommentReadModel,
  target: Pick<Comment, 'owner' | 'repo' | 'number'>,
  id: number
): number | undefined => {
  const parent = model.reviewComments.find((item) => item.id === id && sameDiscussion(item, target));
  return parent?.inReplyToId ?? parent?.id;
};

/** Enforce family-specific root relationships for a new comment. */
const validateCommentRoot = (
  model: CommentReadModel,
  kind: CommentKind,
  comment: Pick<Comment, 'owner' | 'repo' | 'number' | 'inReplyToId'>
): void => {
  if (comment.inReplyToId === undefined) return;
  if (kind === 'issue') throw new CommentDomainError('invalid-root', 'Issue comment cannot have a review root');
  const root = model.reviewComments.find((row) => row.id === comment.inReplyToId && row.inReplyToId === undefined);
  if (!root || !sameDiscussion(root, comment)) throw new CommentDomainError('unknown-root', 'Unknown review root');
};

/** Validate the author, target and review-root invariant for a comment.
 * @param model Current seeded entities.
 * @param kind Comment family.
 * @param comment Candidate comment.
 * @throws CommentDomainError for invalid relationships.
 */
export const validateComment = (
  model: CommentReadModel,
  kind: CommentKind,
  comment: Pick<Comment, 'owner' | 'repo' | 'number' | 'author' | 'inReplyToId'>
): void => {
  if (!hasCommentTarget(model, kind, comment)) {
    throw new CommentDomainError(
      'unknown-target',
      kind === 'issue' ? 'Unknown issue comment target' : 'Unknown review comment target'
    );
  }
  if (!model.users.some((user) => user.id === comment.author.id && user.login === comment.author.login)) {
    throw new CommentDomainError('unknown-author', 'Unknown comment author');
  }
  validateCommentRoot(model, kind, comment);
};

/** Validate all seeded comments before a listener accepts requests.
 * @param model Current seeded entities.
 * @throws CommentDomainError for invalid relationships.
 */
export const validateCommentSeeds = (model: CommentReadModel): void => {
  for (const item of model.issueComments) validateComment(model, 'issue', item);
  for (const item of model.reviewComments) validateComment(model, 'review', item);
};

/** Validate Bearer mappings against seeded users without retaining tokens.
 * @param model Current seeded users.
 * @param mappings Synthetic token mappings.
 * @throws Error for unknown users or duplicate tokens.
 */
export const validateBearerUsers = (
  model: CommentReadModel,
  mappings: readonly {token: string; login: string}[]
): void => {
  const seen = new Set<string>();
  for (const mapping of mappings) {
    if (!model.users.some((user) => user.login === mapping.login)) throw new Error('Unknown Bearer user');
    if (seen.has(mapping.token)) throw new Error('Duplicate Bearer token');
    seen.add(mapping.token);
  }
};
