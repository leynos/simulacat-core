# Users guide

This guide is for library consumers and test-harness integrators. It covers
installation, fixture seeding, configuration, shared writes, and request actors
for the supported GitHub API simulation.

## Introduction

Simulacat Core uses owner-qualified canonical keys so that repositories with
identical short names owned by different accounts do not collide in seeded
stores, REST responses, or GraphQL lookups.

## Getting started

Pack the checkout and install its archive in an existing, empty Bun consumer
project outside this checkout. Set `SIMULACAT_CORE_CHECKOUT` to the absolute
path of this repository and `SIMULACAT_CORE_CONSUMER` to the absolute path of
the consumer directory:

<!-- tested-example: install-local-package -->
```bash
cd "$SIMULACAT_CORE_CHECKOUT"
bun install --frozen-lockfile
bun pm pack --filename "$SIMULACAT_CORE_CONSUMER/simulacat-core.tgz"
cd "$SIMULACAT_CORE_CONSUMER"
bun add ./simulacat-core.tgz
```

Packing runs the package's `prepack` script, which generates and builds the
published files before Bun creates the archive. The consumer therefore resolves
the package's built exports as a normal installation does.

Create `simulation.ts` with a small, explicit fixture:

<!-- tested-example: start-simulator-program -->
```typescript
import {simulation, type InitialState} from 'simulacat-core';

const initialState: InitialState = {
  users: [{login: 'octocat', organizations: ['acme']}],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'awesome-repo'}],
  branches: [{owner: 'acme', repo: 'awesome-repo', name: 'main'}],
  blobs: []
};

const app = simulation({initialState});
const server = await app.listen(Number(process.env['PORT'] ?? 3300));
process.once('SIGINT', () => {void server.ensureClose();});
process.once('SIGTERM', () => {void server.ensureClose();});
console.log(`Listening on http://127.0.0.1:${server.port}`);
```

Start the simulator:

<!-- tested-example: run-simulator-command -->
```bash
bun simulation.ts
```

Point a GitHub client at `BASE_URL`, which defaults to `http://localhost:3300`.
A repository lookup reads the seeded store:

<!-- tested-example: query-simulator-with-curl -->
```bash
BASE_URL="${BASE_URL:-http://localhost:3300}"
curl -fsS "$BASE_URL/repos/acme/awesome-repo" -w '\n'
curl -fsS -H 'x-simulacat-actor: user:octocat' "$BASE_URL/user" -w '\n'
```

The first response describes `acme/awesome-repo`; the second selects the seeded
`octocat` user. Stop the server with Ctrl+C when the session is finished.

For a checkout of this repository, run `bun install` and `make build` before
starting `node bin/start.cjs`. The CLI uses port `3300` by default; set `PORT`
to choose another port. The library example above supplies its own fixtures.

## Five-minute TypeScript harness

After installing the archive above, save this as `installed-seeded-server.ts`
in the consumer directory. Add
`"seeded-demo": "bun installed-seeded-server.ts"` to the `scripts` object in
`package.json` and run `bun run seeded-demo`. Bun adds installed commands to
the program's search path. The example writes `seed.json` in the current
directory.

`simulacat-core-seeded --seed seed.json` accepts the same JSON object as
`simulation({initialState})`. It ignores `PORT`, binds to `127.0.0.1` on an
OS-assigned port and writes one newline-terminated JSON object to stdout after
binding. The event contains `event` (`listening`), `host`, the numeric `port`
and the HTTP `url`. A missing, unreadable or invalid seed produces a diagnostic
on stderr and a non-zero exit before the server starts.

<!-- tested-example: installed-seeded-server -->
```typescript
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import type {InitialState} from 'simulacat-core';

const seed: InitialState = {
  users: [], organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'awesome-repo'}],
  branches: [], blobs: []
};
await writeFile('seed.json', JSON.stringify(seed));

const child = spawn('simulacat-core-seeded', ['--seed', 'seed.json'], {
  stdio: ['ignore', 'pipe', 'inherit']
});
const closed = once(child, 'close');
const lines = createInterface({input: child.stdout});
const events: string[] = [];
lines.on('line', line => events.push(line));
const deadline = setTimeout(() => child.kill('SIGKILL'), 20_000);
let url = '';
try {
  const [line] = await Promise.race([
    once(lines, 'line'),
    closed.then(() => { throw new Error('Server exited before readiness'); })
  ]);
  const ready = JSON.parse(line);
  assert.equal(ready.event, 'listening');
  assert.equal(ready.host, '127.0.0.1');
  assert.ok(Number.isInteger(ready.port) && ready.port > 0 && ready.port <= 65535);
  url = `http://127.0.0.1:${ready.port}`;
  assert.equal(ready.url, url);
  const response = await fetch(`${url}/repos/acme/awesome-repo`, {signal: AbortSignal.timeout(5000)});
  assert.equal(response.status, 200);
  console.log(JSON.stringify(await response.json()));
} finally {
  child.kill(process.env['STOP_SIGNAL'] === 'SIGINT' ? 'SIGINT' : 'SIGTERM');
  const [code, signal] = await closed.finally(() => clearTimeout(deadline));
  assert.equal(signal, null);
  assert.equal(code, 0);
}
assert.equal(events.length, 1);
await assert.rejects(fetch(url, {signal: AbortSignal.timeout(2000)}), (error: unknown) =>
  error instanceof Error && 'code' in error &&
  (error.code === 'ECONNREFUSED' || error.code === 'ConnectionRefused')
);
```

The output includes `"full_name":"acme/awesome-repo"`. Both `SIGTERM` and
`SIGINT` close the listener. Wait for the process to exit before reusing its
resources.

## Configuration and extensions

`simulation()` accepts an `initialState` fixture and optional configuration:

- `apiUrl` changes the mounted REST API root; it defaults to `/`.
- `apiSchema` selects a bundled or custom OpenAPI schema.
- `extend.extendStore` adds store slices, actions, or selectors.
- `extend.openapiHandlers` adds or overrides OpenAPI operation handlers.
- `extend.extendRouter` adds Express routes for a particular test harness.

Name collisions resolve differently for each `extendStore` section:

- Selectors merge with caller selectors last, so an extension can replace a
  built-in selector such as `getRepository`.
- Actions merge with the built-in action set last, so a built-in action such as
  `updateRepository` keeps precedence over an extension with the same name.
  Register an extending action under a fresh name to add behaviour.
- Schema slices merge with caller slices last, so an extension can add a slice
  or replace a built-in slice only by supplying that same key.

The [updating repository metadata](#updating-repository-metadata) section
describes the built-in write action.

See the [API reference](api-reference.md) for argument details and supported
operations, and the [architecture guide](architecture.md#extension-seams) for
the responsibilities of each extension hook. Unlisted API operations should be
treated as unsupported until documented.

The sections below explain identity, fixture construction, shared writes, and
request actors. Contributor setup and validation commands are in the
[developers guide](developers-guide.md); the
[documentation contents](contents.md) links the remaining references.

## OAuth authorization helper

`GET /login/oauth/authorize` is a development helper that redirects to the
supplied `redirect_uri` with the fixed code `dev_code`. The query must contain
one string `redirect_uri`; `state` and `env` are optional string values. Missing
`redirect_uri` or repeating any of these parameters returns status 400 with
`{"message":"Bad Request"}`. When omitted, both `env` and `state` are included
in the redirect with empty values. See the
[API reference](api-reference.md#rest-endpoints) for the supported REST surface.

## Canonical key formats

The canonical identity scheme uses these key formats:

| Entity       | Format                     | Example                                |
| ------------ | -------------------------- | -------------------------------------- |
| Repository   | `owner/name`               | `acme/awesome-repo`                    |
| Branch       | `owner/repo:name`          | `acme/awesome-repo:main`               |
| Blob         | `owner/repo:reference`     | `acme/awesome-repo:docs/api/README.md` |
| Ref          | `owner/repo:qualifiedName` | `acme/awesome-repo:main`               |
| Commit       | `owner/repo:sha`           | `acme/awesome-repo:abc123`             |
| Issue        | `owner/repo#number`        | `acme/awesome-repo#42`                 |
| Pull request | `owner/repo!number`        | `acme/awesome-repo!42`                 |

The `reference` component in blob keys may contain `/`, so paths such as
`docs/api/README.md` remain valid terminal references.

## Repository `node_id` derivation

When a repository fixture omits `node_id`, Simulacat Core derives it as
`base64("Repository:owner/name")`. Use `repositoryNodeId` when code needs the
same canonical node identifier without building a full fixture.

<!-- tested-example: repository-node-id -->
```typescript
import {repositoryNodeId} from 'simulacat-core';

const id = repositoryNodeId({owner: 'acme', name: 'awesome-repo'});
console.log(id);
```

## Migrating seeded refs

A short `main` and `refs/heads/main` select the same branch. A full
`refs/tags/v1` keeps its namespace even for a commit target. An unqualified
name uses the object type. Other namespaces such as `refs/pull/1/head` keep
their full key. Use the same short or full name in GraphQL. REST also accepts
`heads/main` and `tags/v1` after the `git/ref/` path segment.

Remove empty names, incomplete prefixes such as `refs/tags` and repeated
prefixes such as `refs/heads/refs/heads/main`. A branch and tag with the same
short name collide in a repository. Rename one before seeding both.

REST interprets a leading `heads/` or `tags/` as a namespace. To request a
branch literally named `heads/main`, use `git/ref/heads/heads/main`. For a
branch named `tags/v1`, use `git/ref/heads/tags/v1`.

## Fixture builders

Use the fixture builders when tests need parsed repository, branch, ref,
commit, issue, or pull request fixtures without constructing a complete initial
state. See [`docs/api-reference.md`](./api-reference.md) for the detailed
fixture schema fields.

<!-- tested-example: fixture-builders -->
```typescript
import {
  buildRepositoryFixture,
  buildBranchFixture,
  buildRefFixture,
  buildCommitFixture,
  buildIssueFixture,
  buildPullRequestFixture
} from 'simulacat-core';

const repo = buildRepositoryFixture({owner: 'acme', name: 'awesome-repo'});
const branch = buildBranchFixture({
  owner: 'acme',
  repo: 'awesome-repo',
  name: 'main'
});
const commit = buildCommitFixture({
  owner: 'acme',
  repo: 'awesome-repo',
  sha: 'abc123'
});
const ref = buildRefFixture({
  owner: 'acme',
  repo: 'awesome-repo',
  qualifiedName: 'main',
  object: {sha: commit.sha}
});
const issue = buildIssueFixture({
  owner: 'acme',
  repo: 'awesome-repo',
  number: 1,
  title: 'Document first-class entities'
});
const pullRequest = buildPullRequestFixture({
  owner: 'acme',
  repo: 'awesome-repo',
  number: 2,
  title: 'Add entity spine',
  base: {ref: 'main', sha: commit.sha},
  head: {ref: 'feature/entity-spine', sha: 'def456'}
});

console.log(JSON.stringify({repo, branch, commit, ref, issue, pullRequest}));
```

These functions validate their input against the relevant Zod schema and throw
on invalid data.

## Composing actor-aware fixture scenarios

Return the handles needed by the test. The simulator reads the frozen
`initialState` and uses the selected actor for each request.

<!-- tested-example: actor-aware-fixture-scenario -->
```typescript
import {actorHeaders, buildFixtureScenario, simulation} from 'simulacat-core';

const {initialState, handles} = buildFixtureScenario((builder) => {
  const author = builder.user({login: 'alice'});
  const owner = builder.organization({login: 'acme', members: [author]});
  const repository = builder.repository({owner, name: 'widgets'});
  const head = builder.branch({repository, name: 'feature/login', author});
  builder.issue({repository, author, title: 'Login fails'});
  const pull = builder.pullRequest({repository, author, title: 'Fix login', head});
  return {author, pull};
});

const server = await simulation({initialState}).listen(0);
try {
  const url = `http://127.0.0.1:${server.port}`;
  const headers = actorHeaders(handles.author);
  const user = await fetch(`${url}/user`, {headers});
  const pull = await fetch(`${url}/repos/acme/widgets/pulls/${handles.pull.number}`, {headers});
  if (!user.ok || !pull.ok) throw new Error('Scenario request failed');
  console.log(JSON.stringify({user: await user.json(), pull: await pull.json()}));
} finally {
  await server.ensureClose();
}
```

Use [`scenarioBranchSha`](api-reference.md#actor-aware-scenarios) to read the
commit SHA at a seeded branch tip. For hand-built rows,
[`allocateNumber`](api-reference.md#actor-aware-scenarios) checks an explicit
number or selects the next one from the combined issue and pull request numbers.

[`normalizeRefName`](api-reference.md#actor-aware-scenarios) validates a seed
ref and derives its short key. For lookups, use
[`refLookupName`](api-reference.md#actor-aware-scenarios) for a ref name or
[`refLookupNameFromRestPath`](api-reference.md#actor-aware-scenarios) for a
REST path. GraphQL resolves `defaultBranchRef` by exact name first. On a miss,
it retries with the trimmed name only if removing whitespace changes the key.

Use unpadded coordinates. Logins contain up to 39 ASCII letters or digits with
single interior hyphens. Repository names allow letters, digits, dots,
underscores and hyphens. Supply short branch and tag names such as
`feature/login`. Branches and tags share a name space in each repository.

- Pass a repository handle as `forkOf` to create a fork. The fork copies the
  source default tip with the same SHA. Pass a branch from the fork as a pull
  request's `head` and keep the base in the receiving repository. The default
  base is its default branch. The head and base must differ.
- Use `branch({repository, name, from})` to branch from an existing tip.
  Use `tag({repository, name, target})` for a lightweight tag pointing at a
  branch commit. Supply both `path` and `content` to `blob`. Encoding defaults
  to `string`; `base64` is also supported.
- Issues and pull requests share numbers per repository. Automatic numbering
  starts at one and advances past the largest number. An explicit unused number
  can fill a gap. The maximum is 2,147,483,647.
- Supply optional metadata in `attributes` only where the input type permits
  it. Unknown fields and overrides of builder-owned keys fail validation.

Composition is synchronous. A rejected operation consumes no IDs or clock
ticks. If the callback throws, the build returns no scenario. For reproducible
rows, repeat the same ordered calls with the same inputs and options. The clock
starts at midnight UTC on 1 January 2024 unless the second argument supplies an
ISO timestamp in `epoch`. The builder freezes its rows and handles. The
callback's own container remains under caller control.

Catch `FixtureScenarioError` and branch on `code`. Invalid or reused issue and
pull request numbers report `invalid-number`. Other invalid fields use
`invalid-input`. Missing handles, name collisions and inconsistent
relationships use `unknown-reference`, `duplicate` and `invalid-relation`.
Final schema failures use `schema`. The callback preserves an existing
`FixtureScenarioError`. Other exceptions, asynchronous callbacks and calls on a
closed composer report `composition`. Inspect `violations` for detail.

Select `actorHeaders(anonymousFixtureActor)` for anonymous requests. Selecting
a user grants no additional permissions.

## Seeding early collaboration entities

`InitialState` now accepts optional `refs`, `commits`, `issues`, and
`pullRequests` arrays. They default to empty arrays, so existing fixtures do
not need to change.

<!-- tested-example: seed-collaboration-entities -->
```typescript
import {type InitialState, simulation} from 'simulacat-core';

const initialState: InitialState = {
  users: [],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'awesome-repo'}],
  branches: [{owner: 'acme', repo: 'awesome-repo', name: 'main'}],
  blobs: [],
  commits: [{owner: 'acme', repo: 'awesome-repo', sha: 'abc123'}],
  refs: [
    {
      owner: 'acme',
      repo: 'awesome-repo',
      qualifiedName: 'main',
      object: {sha: 'abc123'}
    }
  ],
  issues: [{owner: 'acme', repo: 'awesome-repo', number: 1, title: 'Bug'}],
  pullRequests: [
    {
      owner: 'acme',
      repo: 'awesome-repo',
      number: 2,
      title: 'Fix bug',
      base: {ref: 'main', sha: 'abc123'},
      head: {ref: 'feature/fix', sha: 'def456'}
    }
  ]
};
const app = simulation({initialState});
const server = await app.listen(0);
try {
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const paths = [
    '/repos/acme/awesome-repo/git/ref/main',
    '/repos/acme/awesome-repo/git/commits/abc123',
    '/repos/acme/awesome-repo/issues/1',
    '/repos/acme/awesome-repo/pulls/2'
  ];
  const rest = await Promise.all(
    paths.map(async (path) => {
      const response = await fetch(`${baseUrl}${path}`);
      return {status: response.status, body: await response.json()};
    })
  );
  const query = `query {
    repository(owner: "acme", name: "awesome-repo") {
      defaultBranchRef { name }
      ref(qualifiedName: "main") { name }
      issues(first: 10) { nodes { number } }
      pullRequests(first: 10) { nodes { number } }
    }
  }`;
  const graphQlResponse = await fetch(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({query})
  });
  const graphQl = await graphQlResponse.json();

  console.log(JSON.stringify({rest, graphQl}));
} finally {
  await server.ensureClose();
}
```

Seeded refs, commits, issues, and pull requests are visible through the
documented REST endpoints and through repository GraphQL fields such as
`defaultBranchRef`, `ref`, `issues`, and `pullRequests`.

## Updating repository metadata

`PATCH /repos/{owner}/{repo}` writes repository metadata through the shared
store action path. The current demonstrator intentionally persists only
`description` and `homepage`; policy and visibility fields such as
`visibility`, merge strategy settings, and `default_branch` are accepted by the
request body but ignored until the repository settings roadmap slice implements
them.

<!-- tested-example: patch-repository-metadata -->
```typescript
import {type InitialState, simulation} from 'simulacat-core';

const initialState: InitialState = {
  users: [],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'awesome-repo', visibility: 'public'}],
  branches: [{owner: 'acme', repo: 'awesome-repo', name: 'main'}],
  blobs: []
};
const app = simulation({initialState});
const server = await app.listen(0);
const baseUrl = `http://127.0.0.1:${server.port}`;
try {
  const response = await fetch(`${baseUrl}/repos/acme/awesome-repo`, {
    method: 'PATCH',
    headers: {
      authorization: 'Bearer local-token',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      description: 'Patched via shared action',
      homepage: 'https://docs.example.test',
      visibility: 'private'
    })
  });

  const repository = await response.json();
  const persisted = await fetch(`${baseUrl}/repos/acme/awesome-repo`).then((result) => result.json());
  const organizationRepositories = await fetch(`${baseUrl}/orgs/acme/repos`)
    .then((result) => result.json());
  const graphQlQuery = `query {
    repository(owner: "acme", name: "awesome-repo") {
      description
      visibility
    }
  }`;
  const graphQl = await fetch(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({query: graphQlQuery})
  }).then((result) => result.json());

  console.log(JSON.stringify({repository, persisted, organizationRepositories, graphQl}));
} finally {
  await server.ensureClose();
}
```

The persisted description is visible through `GET /repos/{owner}/{repo}`,
`GET /orgs/{org}/repos`, and GraphQL `repository(owner:, name:)` reads. REST
responses also include the persisted homepage. The PATCH response is shaped
from the stored repository rather than the request body, so it matches those
subsequent reads. Repository write routes do not validate real GitHub tokens.

## Request-derived URLs

REST and GraphQL payload URLs are derived from the request that produced the
response. A simulator listening on a random port returns repository, issue,
pull request, commit, ref, branch, and organization URLs that point back at
that same host and port.

`apiUrl` controls the mounted API root and is included in API URLs:

<!-- tested-example: mount-api-under-v3 -->
```typescript
import {type InitialState, simulation} from 'simulacat-core';

const initialState: InitialState = {
  users: [],
  organizations: [{login: 'acme'}],
  repositories: [{owner: 'acme', name: 'awesome-repo'}],
  branches: [],
  blobs: []
};
const app = simulation({
  apiUrl: '/api/v3',
  initialState
});
const server = await app.listen(0);
try {
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const repository = await fetch(`${baseUrl}/api/v3/repos/acme/awesome-repo`)
    .then((response) => response.json());

  console.log(JSON.stringify(repository));
} finally {
  await server.ensureClose();
}
```

A request to `/api/v3/repos/acme/awesome-repo` returns API links under
`/api/v3/...` and web links under `/...` on the request host.

Fixture URL fields are overrides. When a fixture explicitly seeds a URL, the
projectors preserve it; when the field is omitted, the adapters derive it from
the request. Nullable URL fields can still be set to `null` deliberately.

<!-- tested-example: preserve-fixture-url-overrides -->
```typescript
import {simulation} from 'simulacat-core';

const app = simulation({
  initialState: {
    users: [],
    organizations: [{login: 'acme'}],
    repositories: [
      {
        owner: 'acme',
        name: 'awesome-repo',
        html_url: 'https://docs.example.test/acme/awesome-repo',
        mirror_url: null
      }
    ],
    branches: [],
    blobs: []
  }
});
const server = await app.listen(0);
try {
  const repository = await fetch(`http://127.0.0.1:${server.port}/repos/acme/awesome-repo`)
    .then((response) => response.json());

  console.log(JSON.stringify(repository));
} finally {
  await server.ensureClose();
}
```

If a request has no usable `Host` header, Simulacat Core uses the absolute
`SIMULACAT_GITHUB_API_URL` environment variable as a fallback base. Normal HTTP
requests should not need that fallback because the request host is preferred.

## Request actors

Authenticated-user surfaces use a simulator-controlled request actor instead of
the first seeded user. Set the preferred `x-simulacat-actor` header when a test
needs `/user`, `/user/memberships/orgs`, or GraphQL `viewer` to run as a
specific seeded user.

| Actor kind   | Header value                   | Observable behaviour                                                                   |
| ------------ | ------------------------------ | -------------------------------------------------------------------------------------- |
| Anonymous    | `anonymous` or no actor header | `/user` returns 401 and `viewer` fails with `Authentication required`.                 |
| User         | `user:octocat`                 | `/user` and `viewer` resolve the seeded user whose login is `octocat`.                 |
| App          | `app:1` or `app:simulator-app` | The actor is parsed for later policy work, but authenticated-user surfaces return 401. |
| Installation | `installation:1`               | The actor is parsed for later policy work, but authenticated-user surfaces return 401. |

`x-simulacat-user: octocat` and `x-github-user: octocat` remain compatibility
aliases for `user:octocat`. Prefer `x-simulacat-actor` for new tests because it
can represent all supported actor kinds. These headers do not validate real
GitHub personal access tokens, OAuth tokens, GitHub App JWTs, or installation
tokens.

## Store key helpers and parsers

The public store key helpers format and parse canonical keys:

- `repositoryStoreKey({owner, name})` formats a repository key.
- `branchStoreKey({owner, repo, name})` formats a branch key.
- `blobStoreKey({owner, repo, path?, sha?})` formats a blob key.
- `refStoreKey({owner, repo, qualifiedName})` formats a ref key.
- `commitStoreKey({owner, repo, sha})` formats a commit key.
- `issueStoreKey({owner, repo, number})` formats an issue key.
- `pullRequestStoreKey({owner, repo, number})` formats a pull request key.
- `parseRepositoryStoreKey(key)` parses and validates a repository key.
- `parseBranchStoreKey(key)` parses and validates a branch key.
- `parseBlobStoreKey(key)` parses and validates a blob key.
- `parseRefStoreKey(key)` parses and validates a ref key.
- `parseCommitStoreKey(key)` parses and validates a commit key.
- `parseIssueStoreKey(key)` parses and validates an issue key.
- `parsePullRequestStoreKey(key)` parses and validates a pull request key.

All parsers throw a descriptive `Error` on malformed input.

## Cross-owner isolation

Seeding two repositories with the same `owner/name` canonical key throws at
parse time. Repositories with the same short `name` remain distinct when their
`owner` values differ, so `acme/awesome-repo` and `globex/awesome-repo` can
coexist safely.

## Breaking changes

Read the [0.6.5 migration guide](v0-6-5-migration-guide.md) for seed coordinate
changes, ref keys and shared numbering.

### 1.3.2 — Seeded ref keys (unreleased)

Before upgrading, check the [0.6.5 migration guide](v0-6-5-migration-guide.md)
for the unreleased changes. See [Migrating seeded refs](#migrating-seeded-refs)
for accepted spellings and collision handling.

| Seed input                           | Earlier behaviour                   | New behaviour       |
| ------------------------------------ | ----------------------------------- | ------------------- |
| `refs/heads/main` or `refs/tags/v1`  | Full spelling could become the key  | Uses `main` or `v1` |
| Empty name after a prefix            | Could produce an empty key          | Rejected            |
| Nested namespace                     | Could become a literal key          | Rejected            |
| `refs/`, `refs/heads` or `refs/tags` | Could be treated as an ordinary ref | Rejected            |

### 1.1.1 — Narrowed store key helper input types

`repositoryStoreKey`, `branchStoreKey`, and `blobStoreKey` now accept narrower
input shapes rather than the `GitHubRepository`, `GitHubBranch`, and
`GitHubBlob` entity types. Calls passing complete entity objects continue to
work, but explicit parameter type annotations must use the new input shapes.

#### `repositoryStoreKey`

The helper now takes only an owner's login and repository name:

<!-- tested-example: repository-store-key -->
```typescript
import {repositoryStoreKey} from 'simulacat-core';

const key = repositoryStoreKey({owner: 'acme', name: 'awesome-repo'});
console.log(key);
```

#### `branchStoreKey`

The branch helper takes only an owner's login, repository name, and branch name:

<!-- tested-example: branch-store-key -->
```typescript
import {branchStoreKey} from 'simulacat-core';

const key = branchStoreKey({owner: 'acme', repo: 'awesome-repo', name: 'main'});
console.log(key);
```

#### `blobStoreKey`

The blob helper takes repository coordinates and either a path or SHA:

<!-- tested-example: blob-store-key -->
```typescript
import {blobStoreKey} from 'simulacat-core';

const key = blobStoreKey({owner: 'acme', repo: 'awesome-repo', path: 'README.md'});
console.log(key);
```

### 1.2.1 — Request-scoped actor resolution

`GET /user`, `GET /user/memberships/orgs`, and `Query.viewer` no longer fall
back to the first seeded user when no actor header is present. They now return
HTTP 401 with `Authentication required` for unauthenticated requests.

| Scenario                               | Before 1.2.1                    | After 1.2.1                                 |
| -------------------------------------- | ------------------------------- | ------------------------------------------- |
| No actor header sent                   | First seeded user returned      | 401 `{"message":"Authentication required"}` |
| `x-simulacat-user: <login>` sent       | Named user returned (unchanged) | Named user returned (unchanged)             |
| `x-simulacat-actor: user:<login>` sent | Not supported                   | Named user returned                         |

Set `x-simulacat-actor: user:<login>` (or a legacy alias) on every request that
must exercise `/user`, `/user/memberships/orgs`, or `viewer`.

For REST authenticated-user routes, both `GET /user` and
`GET /user/memberships/orgs` require `x-simulacat-actor: user:<login>` or a
legacy user alias. Without an actor that resolves to a seeded user, these
routes return HTTP 401 with `{"message":"Authentication required"}`.

## Simulate issue comments and review replies

See the [planned v0.7.0 migration guide](v0-7-0-migration-guide.md) for
adoption steps.

Pass `comments` beside `initialState` to seed comment conversations for REST
clients. Each simulator instance keeps its own comments and consumes its own
fault rules. Use synthetic bearer tokens whose mapped login exists in the
seeded users. `onRequest` receives a bounded set of fields suitable for test
assertions. Use `createRequestLog(100)` to retain the newest 100 events.
Requests to `/graphql` carry the fixed route label `/graphql`. The event omits
the query string, operation name and variables. Unrelated paths such as
`/private/graphql` retain the `/unmapped` label.

GraphQL accepts both `application/vnd.github+json` and the versioned
`application/vnd.github.v3+json` media type for JSON results.

<!-- tested-example: simulate-review-reply -->
```typescript
import {createRequestLog, simulation} from 'simulacat-core';

const log = createRequestLog(100);

const app = simulation({
  initialState: {
    users: [
      {id: 7, login: 'mona', organizations: []},
      {id: 8, login: 'writer', organizations: []}
    ],
    organizations: [{login: 'acme'}],
    repositories: [{owner: 'acme', name: 'widgets'}],
    branches: [{owner: 'acme', repo: 'widgets', name: 'main'}],
    blobs: [],
    issues: [{owner: 'acme', repo: 'widgets', number: 123, title: 'Test'}],
    pullRequests: [{
      owner: 'acme', repo: 'widgets', number: 123, title: 'Test',
      base: {ref: 'main', sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'},
      head: {ref: 'topic', sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}
    }]
  },
  comments: {
    reviewComments: [{
      owner: 'acme', repo: 'widgets', number: 123, id: 5001,
      author: {id: 7, login: 'mona', type: 'User'}, body: 'Review',
      createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z'
    }],
    bearerUsers: [{token: 'synthetic-only', login: 'writer'}],
    now: '2026-01-02T00:00:00Z'
  },
  onRequest: log.onRequest
});

const server = await app.listen(0);
try {
  const response = await fetch(
    `http://localhost:${server.port}/repos/acme/widgets/pulls/123/comments/5001/replies`,
    {method: 'POST', headers: {authorization: 'Bearer synthetic-only',
      'content-type': 'application/json'}, body: JSON.stringify({body: 'A reply'})}
  );
  const reply = await response.json();
  const read = await fetch(
    `http://localhost:${server.port}/repos/acme/widgets/pulls/comments/${reply.id}`
  );
  const stored = await read.json();
  const observed = log.snapshot();
  console.log(JSON.stringify({status: response.status, readStatus: read.status,
    body: stored.body, root: stored.in_reply_to_id, login: stored.user.login,
    observations: observed.requests.length, lost: observed.lost}));
} finally {
  await server.ensureClose();
}
```

By default, response links point to the simulator, including a configured API
root. For clients that verify ownership against GitHub, set
`comments.canonicalOwnership` to `true`. This makes `html_url`, `issue_url` and
`pull_request_url` identify public GitHub resources. Treat them as identifiers
in that mode. Follow the comment's `url` for local read-back.

Comment timestamps and `since` filters accept at most three fractional digits.
Finer precision is rejected to preserve strict comparisons.

Seeded comments and new writes require a non-empty body. An empty body fails
fixture validation, and REST returns HTTP 422 for an invalid write before
consuming a configured fault.

The REST surface includes issue comment and pull review comment lists, single
reads, issue comment creation, and inline review replies. Lists accept `page`,
`per_page` up to 100, and `since`. A `Link` header with `rel="next"` signals a
following page. A fault rule selects `method: 'POST'`, an exact API `path`, a
positive `times` count, an HTTP error `status`, and a `phase` of `before` or
`after`. An `after` failure stores the comment before returning the error so a
client can read it back. Request observations contain a sequence, method, route
template, and status. They omit credentials and body text.

Use synchronous observers. Core isolates exceptions after the response has
finished and discards the error to avoid logging private data. Record failures
inside the callback if the test needs to distinguish them from missing events.

Check `/metrics` for listener-local counters. The
`simulacat_comment_writes_total` counter groups completed comment POST handlers
by `family` (issue or review) and `outcome`. A normal creation increments
`created`. A simulated fault increments `before` or `after` according to its
storage phase. A conflicting write increments `conflict` and returns 409.
Unconfirmed storage increments `write-failure` and returns 500. The other
categories are `unauthenticated`, `not-found`, `validation` and a fallback
`refused`. Parser failures before dispatch are excluded.
`simulacat_observer_failures_total` counts synchronous callback exceptions
without retaining messages. A scrape excludes its own completion. A missing or
invalid user also increments the REST authentication failure counter for the
route template, without exposing the submitted credential.

Supplying either `comments` or `onRequest` disables the foundation server's raw
request log, including its display on `/simulation`. It suppresses actor debug
output for the request and disables foundation action dumps even when
`extend.extendStore.logs` is enabled. Core excludes `X-Request-Id` and
`X-Correlation-Id` from protected diagnostic contexts. Caller extensions still
receive the original headers and must protect them. Malformed JSON returns a
JSON error with status 400 before comment writes or fault consumption.
Oversized JSON returns 413. An unsupported charset or content encoding returns
415. These failures count as observations. The shared store retains the seeded
and created comments for read-back. Replies to an existing reply reference the
original review comment.

Express can trace incoming URLs and content headers before Core handles a
request. Turn off `DEBUG` tracing for `router`, its route and layer loggers,
`body-parser:json`, `body-parser:urlencoded` and `finalhandler` before
importing Core. Protected simulations reject these settings at startup. Keep
tracing disabled throughout the listener's lifetime. Core leaves unrelated
loggers and other servers' settings unchanged.
