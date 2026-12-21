/**
 * @file Project stored comments into GitHub-shaped HTTP responses.
 *
 * The REST handlers use the same projection for reads and writes so a newly
 * created row has consistent links when a client fetches it again.
 */
import type {BaseUrls} from '../http/request-url.ts';
import type {Comment, CommentKind} from '../store/comments.ts';

/** URL ownership controls required by comment projection. */
export type CommentProjection = {urls: BaseUrls; canonicalOwnership: boolean; isPullRequest: boolean};

/** Project a stored comment into its REST representation.
 * @param item Stored comment.
 * @param kind Comment family.
 * @param input URL and ownership projection controls.
 * @returns GitHub-shaped comment response.
 */
export const projectComment = (item: Comment, kind: CommentKind, input: CommentProjection) => {
  const slug = `${encodeURIComponent(item.owner)}/${encodeURIComponent(item.repo)}`;
  const base = `${input.urls.apiBaseUrl}/repos/${slug}`;
  const ownerBase = input.canonicalOwnership ? `https://api.github.com/repos/${slug}` : base;
  const web = `${input.canonicalOwnership ? 'https://github.com' : input.urls.webBaseUrl}/${slug}`;
  const common = {
    id: item.id,
    body: item.body,
    user: item.author,
    created_at: new Date(item.createdAt).toISOString(),
    updated_at: new Date(item.updatedAt).toISOString()
  };
  if (kind === 'issue') {
    return {
      ...common,
      url: `${base}/issues/comments/${item.id}`,
      issue_url: `${ownerBase}/issues/${item.number}`,
      html_url: `${web}/${input.isPullRequest ? 'pull' : 'issues'}/${item.number}#issuecomment-${item.id}`
    };
  }
  const projected = {
    ...common,
    url: `${base}/pulls/comments/${item.id}`,
    pull_request_url: `${ownerBase}/pulls/${item.number}`,
    html_url: `${web}/pull/${item.number}#discussion_r${item.id}`
  };
  return item.inReplyToId ? {...projected, in_reply_to_id: item.inReplyToId} : projected;
};
