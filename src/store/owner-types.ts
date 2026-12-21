/**
 * @file Public repository owner projections and fixture-backed owner resolution.
 *
 * The store entry point exposes these projections to callers that need owner
 * details without coupling their code to the underlying table layout.
 */
import type {GitHubAppInstallation, GitHubOrganization, GitHubRepository, GitHubUser} from './entities.ts';

export type GitHubOrganizationWithRepositories = GitHubOrganization & {
  repositories: GitHubRepository[];
};

export type GitHubAppInstallationWithAccount = Omit<GitHubAppInstallation, 'account'> & {
  account: GitHubOrganization;
  target_id?: GitHubOrganization['id'];
  target_type?: GitHubOrganization['type'];
};

export type GitHubRepoOwner = Omit<GitHubOrganization, 'name' | 'email'> & {
  id: number;
};

/**
 * Public projection of a user-owned repository owner.
 *
 * Deliberately omits internal-only user fields (notably `email`, `name`, `bio`,
 * and `organizations`) so REST and GraphQL responses never leak them through the
 * repository owner slot.
 */
export type GitHubPublicUserOwner = {
  id: GitHubUser['id'];
  login: GitHubUser['login'];
  type: 'User';
  avatar_url: GitHubUser['avatar_url'];
  url?: GitHubUser['url'];
};

export type GitHubRepositoryOwner = GitHubRepoOwner | GitHubPublicUserOwner;

export type GitHubRepositoryWithOrganizationOwner = Omit<GitHubRepository, 'id' | 'owner'> & {
  id: number;
  owner: GitHubRepositoryOwner | string;
};

/** Reshapes a GitHub organisation into the repository owner subset. */
const toRepoOwner = (org: GitHubOrganization): GitHubRepoOwner => ({
  id: Number(org.id),
  login: org.login,
  node_id: org.node_id,
  type: org.type,
  description: org.description,
  created_at: org.created_at,
  teams: org.teams,
  avatar_url: org.avatar_url,
  gravatar_id: org.gravatar_id,
  site_admin: org.site_admin,
  url: org.url,
  html_url: org.html_url,
  followers_url: org.followers_url,
  following_url: org.following_url,
  gists_url: org.gists_url,
  starred_url: org.starred_url,
  subscriptions_url: org.subscriptions_url,
  organizations_url: org.organizations_url,
  repos_url: org.repos_url,
  events_url: org.events_url,
  received_events_url: org.received_events_url,
  hooks_url: org.hooks_url,
  issues_url: org.issues_url,
  members_url: org.members_url,
  public_members_url: org.public_members_url
});

/** Projects a seeded user into the public repository-owner subset. */
const toPublicUserOwner = (user: GitHubUser): GitHubPublicUserOwner => ({
  id: user.id,
  login: user.login,
  type: 'User',
  avatar_url: user.avatar_url,
  url: user.url
});

/** Resolves a seeded user or organization to a public repository owner.
 * @param organizations Seeded organizations indexed by login.
 * @param users Seeded users indexed by login.
 * @param owner Repository owner's login.
 * @returns A public owner projection or the unresolved owner login.
 */
export const resolveRepositoryOwner = (
  organizations: Record<string, GitHubOrganization> | undefined,
  users: Record<string, GitHubUser> | undefined,
  owner: string
): GitHubRepositoryOwner | string => {
  const organization = organizations?.[owner];
  if (organization) return toRepoOwner(organization);
  const user = users?.[owner];
  return user ? toPublicUserOwner(user) : owner;
};
