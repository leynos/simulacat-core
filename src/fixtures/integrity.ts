/** @file Validates relationships in the effective, converted fixture tables. */
import {branchStoreKey, commitStoreKey, refStoreKey, repositoryStoreKey} from '../store/keys.ts';
import {validNumber} from './numbering.ts';
import type {convertInitialStateToStoreState} from '../store/entities.ts';
import type {FixtureViolation} from './errors.ts';

type StoreTables = NonNullable<ReturnType<typeof convertInitialStateToStoreState>>;
type IntegrityRule = (tables: StoreTables) => FixtureViolation[];

/** Creates one typed integrity diagnostic. */
const makeViolation = (code: FixtureViolation['code'], entity: string, message: string) => ({code, entity, message});

/** Describes a row whose repository coordinates do not resolve. */
const missingRepositoryViolation = (entity: string, owner: string, repo: string): FixtureViolation =>
  makeViolation('unknown-reference', entity, `Repository "${owner}/${repo}" is not seeded.`);

/** Checks the shared user and organization account namespace. */
const accountExists = (tables: StoreTables, login: string): boolean =>
  Object.hasOwn(tables.users, login) || Object.hasOwn(tables.organizations, login);

/** Resolves a repository by its canonical owner and name key. */
const repositoryExists = (tables: StoreTables, owner: string, repo: string): boolean =>
  tables.repositories[repositoryStoreKey({owner, name: repo})] !== undefined;

/** Checks every organization membership declared by a seeded user. */
const userOrganizationViolations: IntegrityRule = (tables) =>
  Object.values(tables.users).flatMap(({login, organizations}) =>
    organizations.flatMap((organization) =>
      Object.hasOwn(tables.organizations, organization)
        ? []
        : [
            makeViolation(
              'unknown-reference',
              'user',
              `Organization "${organization}" named by "${login}" is not seeded.`
            )
          ]
    )
  );

/** Checks the ASCII namespace without rewriting the spelling used by REST. */
function duplicateNames(entity: string, names: string[]): FixtureViolation[] {
  const seen = new Set<string>();
  return names.flatMap((name) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return [makeViolation('duplicate', entity, `Duplicate ${entity} "${name}".`)];
    seen.add(key);
    return [];
  });
}

/** Users and organizations compete for the same login. */
const identityViolations: IntegrityRule = (tables) => [
  ...duplicateNames('account', [...Object.keys(tables.users), ...Object.keys(tables.organizations)]),
  ...duplicateNames(
    'repository',
    Object.values(tables.repositories).map((row) => repositoryStoreKey(row))
  )
];

/** Requires one installation whose account identity matches each organization. */
const organizationInstallationViolations: IntegrityRule = (tables) =>
  Object.values(tables.organizations).flatMap((organization) => {
    const installations = Object.values(tables.installations).filter(
      (installation) => installation.account === organization.login
    );
    if (installations.length > 1) {
      return [
        makeViolation('duplicate', 'installation', `Organization "${organization.login}" has multiple installations.`)
      ];
    }

    const installation = installations[0];
    if (!installationMatchesOrganization(installation, organization)) {
      return [
        makeViolation(
          'invalid-relation',
          'installation',
          `Organization "${organization.login}" has no matching installation.`
        )
      ];
    }
    return [];
  });

/** Checks an installation's account id and type against its organization. */
const installationMatchesOrganization = (
  installation: StoreTables['installations'][string] | undefined,
  organization: StoreTables['organizations'][string]
): boolean => {
  if (installation === undefined) return false;
  if (installation.target_id !== organization.id) return false;
  return installation.target_type === organization.type;
};

/** Checks repository owners and declared default branches. */
const repositoryViolations: IntegrityRule = (tables) =>
  Object.values(tables.repositories).flatMap((repository) => {
    const ownerExists = accountExists(tables, repository.owner);
    const defaultBranchExists =
      tables.branches[
        branchStoreKey({owner: repository.owner, repo: repository.name, name: repository.default_branch.trim()})
      ] !== undefined;
    return [
      ...(ownerExists
        ? []
        : [makeViolation('unknown-reference', 'repository', `Owner "${repository.owner}" is not seeded.`)]),
      ...(defaultBranchExists
        ? []
        : [
            makeViolation(
              'unknown-reference',
              'repository',
              `Default branch of "${repository.full_name}" is not seeded.`
            )
          ])
    ];
  });

/** Compares a branch ref with its short name and tip SHA. */
const branchRefMatches = (branch: StoreTables['branches'][string], ref: StoreTables['refs'][string]): boolean => {
  if (ref.ref !== `refs/heads/${branch.name}`) return false;
  if (ref.object.type !== 'commit') return false;
  return ref.object.sha === branch.commit.sha;
};

/** Checks that a branch has its matching ref row. */
const branchRefViolations = (tables: StoreTables, branch: StoreTables['branches'][string]): FixtureViolation[] => {
  const ref = tables.refs[refStoreKey({owner: branch.owner, repo: branch.repo, qualifiedName: branch.name})];
  if (ref === undefined) {
    return [makeViolation('unknown-reference', 'branch', `Ref for branch "${branch.name}" is not seeded.`)];
  }
  if (branchRefMatches(branch, ref)) return [];
  return [makeViolation('invalid-relation', 'branch', `Branch "${branch.name}" does not match its ref.`)];
};

/** Checks the branch's commit row in the same repository. */
const branchCommitViolations = (tables: StoreTables, branch: StoreTables['branches'][string]): FixtureViolation[] =>
  tables.commits[commitStoreKey({owner: branch.owner, repo: branch.repo, sha: branch.commit.sha})] === undefined
    ? [makeViolation('unknown-reference', 'branch', `Branch "${branch.name}" points at an unseeded commit.`)]
    : [];

/** Checks repository, ref, and commit coherence for every branch. */
const branchViolations: IntegrityRule = (tables) =>
  Object.values(tables.branches).flatMap((branch) => [
    ...(repositoryExists(tables, branch.owner, branch.repo)
      ? []
      : [missingRepositoryViolation('branch', branch.owner, branch.repo)]),
    ...branchRefViolations(tables, branch),
    ...branchCommitViolations(tables, branch)
  ]);

/** Requires lightweight tag refs to point at seeded commits. */
const taggedRefViolations: IntegrityRule = (tables) =>
  Object.values(tables.refs).flatMap((ref) => {
    if (!ref.ref.startsWith('refs/tags/')) return [];
    if (ref.object.type !== 'commit')
      return [makeViolation('invalid-relation', 'tag', `Tag "${ref.ref}" is not lightweight.`)];
    return tables.commits[commitStoreKey({owner: ref.owner, repo: ref.repo, sha: ref.object.sha})] === undefined
      ? [makeViolation('unknown-reference', 'tag', `Tag "${ref.ref}" points at an unseeded commit.`)]
      : [];
  });

/** Checks that commit parents resolve inside their repository. */
const commitViolations: IntegrityRule = (tables) =>
  Object.values(tables.commits).flatMap((commit) => {
    return [
      ...(repositoryExists(tables, commit.owner, commit.repo)
        ? []
        : [missingRepositoryViolation('commit', commit.owner, commit.repo)]),
      ...commit.parents.flatMap((parent) =>
        tables.commits[commitStoreKey({owner: commit.owner, repo: commit.repo, sha: parent.sha})] === undefined
          ? [
              makeViolation(
                'unknown-reference',
                'commit',
                `Parent "${parent.sha}" is not seeded in "${commit.owner}/${commit.repo}".`
              )
            ]
          : []
      )
    ];
  });

/** Checks that blobs name a seeded repository. */
const blobViolations: IntegrityRule = (tables) =>
  Object.values(tables.blobs).flatMap((blob) =>
    repositoryExists(tables, blob.owner, blob.repo) ? [] : [missingRepositoryViolation('blob', blob.owner, blob.repo)]
  );

/** Checks repository and author references on issues. */
const issueViolations: IntegrityRule = (tables) =>
  Object.values(tables.issues).flatMap((issue) => {
    return [
      ...(repositoryExists(tables, issue.owner, issue.repo)
        ? []
        : [missingRepositoryViolation('issue', issue.owner, issue.repo)]),
      ...(Object.hasOwn(tables.users, issue.user.login)
        ? []
        : [makeViolation('unknown-reference', 'issue', `Author "${issue.user.login}" is not a seeded user.`)])
    ];
  });

/** Matches a pull request endpoint against its seeded branch ref. */
const pullRequestRefMatches = (
  endpoint: StoreTables['pullRequests'][string]['base'] | StoreTables['pullRequests'][string]['head'],
  ref: StoreTables['refs'][string]
): boolean => {
  if (ref.ref !== `refs/heads/${endpoint.ref}`) return false;
  if (ref.object.type !== 'commit') return false;
  return ref.object.sha === endpoint.sha;
};

/** Checks that a pull request base uses its own repository coordinates. */
const baseBelongsToRepository = (pullRequest: StoreTables['pullRequests'][string]): boolean =>
  pullRequest.base.owner === pullRequest.owner && pullRequest.base.repo === pullRequest.repo;

/** Checks one pull request base or head ref and SHA. */
const pullRequestEndpointViolations = (
  tables: StoreTables,
  entity: 'pull request base' | 'pull request head',
  endpoint: StoreTables['pullRequests'][string]['base'] | StoreTables['pullRequests'][string]['head']
): FixtureViolation[] => {
  if (!repositoryExists(tables, endpoint.owner, endpoint.repo)) {
    return [missingRepositoryViolation(entity, endpoint.owner, endpoint.repo)];
  }
  const ref = tables.refs[refStoreKey({owner: endpoint.owner, repo: endpoint.repo, qualifiedName: endpoint.ref})];
  if (ref === undefined) {
    return [
      makeViolation(
        'unknown-reference',
        entity,
        `Ref for "${endpoint.owner}/${endpoint.repo}:${endpoint.ref}" is not seeded.`
      )
    ];
  }
  if (pullRequestRefMatches(endpoint, ref)) return [];
  return [makeViolation('invalid-relation', entity, `Ref "${endpoint.ref}" does not match its pull request SHA.`)];
};

/** Checks pull request authors, repositories, base/head refs, and tip SHAs. */
const pullRequestViolations: IntegrityRule = (tables) =>
  Object.values(tables.pullRequests).flatMap((pullRequest) => {
    return [
      ...(repositoryExists(tables, pullRequest.owner, pullRequest.repo)
        ? []
        : [missingRepositoryViolation('pull request', pullRequest.owner, pullRequest.repo)]),
      ...(Object.hasOwn(tables.users, pullRequest.user.login)
        ? []
        : [
            makeViolation(
              'unknown-reference',
              'pull request',
              `Author "${pullRequest.user.login}" is not a seeded user.`
            )
          ]),
      ...(baseBelongsToRepository(pullRequest)
        ? []
        : [
            makeViolation(
              'invalid-relation',
              'pull request base',
              'Base branch is outside the pull request repository.'
            )
          ]),
      ...pullRequestEndpointViolations(tables, 'pull request base', pullRequest.base),
      ...pullRequestEndpointViolations(tables, 'pull request head', pullRequest.head)
    ];
  });

/** Validates the shared issue and pull request number sequence. */
const numberViolations: IntegrityRule = (tables) => {
  const numberedRows = [
    ...Object.values(tables.issues).map((row) => ({entity: 'issue', row})),
    ...Object.values(tables.pullRequests).map((row) => ({entity: 'pull request', row}))
  ];
  const usedByRepository = new Map<string, Set<number>>();
  return numberedRows.flatMap(({entity, row}) => {
    const number = row.number;
    if (!validNumber.safeParse(number).success) {
      return [makeViolation('invalid-number', entity, `Number ${String(number)} is outside the supported range.`)];
    }

    const repository = repositoryStoreKey({owner: row.owner, name: row.repo});
    const usedNumbers = usedByRepository.get(repository) ?? new Set<number>();
    if (usedNumbers.has(number)) {
      return [makeViolation('duplicate', entity, `Number ${number} is already used in "${repository}".`)];
    }
    usedNumbers.add(number);
    usedByRepository.set(repository, usedNumbers);
    return [];
  });
};

const integrityRules: readonly IntegrityRule[] = [
  identityViolations,
  userOrganizationViolations,
  organizationInstallationViolations,
  repositoryViolations,
  branchViolations,
  taggedRefViolations,
  commitViolations,
  blobViolations,
  issueViolations,
  pullRequestViolations,
  numberViolations
];

/**
 * Finds relationship violations in the converted tables that the simulator reads.
 *
 * @param tables Effective store tables from `convertInitialStateToStoreState`.
 * @returns Violations for missing references, duplicate coordinates, invalid
 * numbers, and inconsistent relations.
 * @example
 * ```ts
 * const violations = findStoreIntegrityViolations(tables);
 * ```
 */
export const findStoreIntegrityViolations = (tables: StoreTables): FixtureViolation[] =>
  integrityRules.flatMap((rule) => rule(tables));
