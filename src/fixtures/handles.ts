/** @file Defines immutable, type-branded coordinates for fixture entities. */

const handleBrand: unique symbol = Symbol('fixture-handle');

export interface Branded<Kind> {
  readonly kind: Kind;
  readonly [handleBrand]: Kind;
}
type Handle<Kind extends string, Fields extends object> = Branded<Kind> & Readonly<Fields>;

type Account = {
  /** Case-preserving login. */
  login: string;
};
type Location = {
  /** Login of the repository owner. */
  owner: string;
  /** Repository name within the owner account. */
  repo: string;
};
type NamedRef = Location & {
  /** Short branch or tag name. */
  name: string;
};
type Numbered = Location & {
  /** Shared issue or pull request number. */
  number: number;
};
type FieldsByKind = {
  user: Account;
  organization: Account;
  branch: NamedRef;
  tag: NamedRef;
  issue: Numbered;
  pullRequest: Numbered;
  repository: {
    /** Login of the repository owner. */
    owner: string;
    /** Repository name. */
    name: string;
    /** Branch seeded with this repository. */
    defaultBranch: BranchHandle;
  };
  blob: Location & {
    /** Repository-relative blob path. */
    path: string;
  };
};
type Coordinate<K extends keyof FieldsByKind> = Handle<K, FieldsByKind[K]>;
/** A seeded user coordinate. */
export type UserHandle = Coordinate<'user'>;
/** A seeded organization coordinate. */
export type OrganizationHandle = Coordinate<'organization'>;
/** A seeded user or organization coordinate. */
export type OwnerHandle = UserHandle | OrganizationHandle;
/** A repository branch coordinate. */
export type BranchHandle = Coordinate<'branch'>;
/** A repository coordinate and its default branch. */
export type RepositoryHandle = Coordinate<'repository'>;
/** A lightweight tag coordinate. */
export type TagHandle = Coordinate<'tag'>;
/** A repository blob path coordinate. */
export type BlobHandle = Coordinate<'blob'>;
/** An issue coordinate. */
export type IssueHandle = Coordinate<'issue'>;
/** A pull request coordinate. */
export type PullRequestHandle = Coordinate<'pullRequest'>;
/** The anonymous actor accepted by the request header helper. */
export type AnonymousFixtureActor = Readonly<{
  /** Selects the anonymous request actor. */
  kind: 'anonymous';
}>;
/** A user handle or the anonymous actor. */
export type FixtureActor = UserHandle | AnonymousFixtureActor;

/** Creates a frozen handle whose type prevents mixing entity coordinates.
 * @param kind Entity kind.
 * @param fields Canonical coordinates for that kind.
 * @returns A branded, frozen coordinate record.
 * @example handle('user', {login: 'alice'})
 */
export function handle<Kind extends keyof FieldsByKind>(
  kind: Kind,
  fields: FieldsByKind[Kind]
): Handle<Kind, FieldsByKind[Kind]> {
  const result = {...fields, kind, [handleBrand]: kind};
  Object.freeze(result);
  return result;
}
