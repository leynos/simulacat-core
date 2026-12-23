# Developers guide

This guide covers setup, validation, and contribution workflows for Simulacat
Core maintainers. The repository uses Bun, Biome, TypeScript, and a small
Makefile wrapper for common tasks.

The [architecture guide](architecture.md) explains the design and extension
boundaries; the [repository layout](repository-layout.md) identifies the
implementation, tests, and generated files. The
[documentation contents](contents.md) links the shared standards and delivery
records.

## Local setup

```bash
bun install
```

The package expects Bun to run scripts, tests, and formatting commands.

`tsconfig.json` emits for the `ES2022` target but type-checks against the `DOM`
and `ES2023` libraries. The library setting is deliberate: the codebase uses
`toSorted()` and `toReversed()` for immutable ordering, whose declarations are
provided by `ES2023`. The `lib` setting affects type-checking only: an `ES2022`
emit target does not downlevel these method calls or provide a polyfill. Check
that each supported Node.js or Bun runtime supplies both methods, or provide a
polyfill. See the [TypeScript `lib` reference][typescript-lib] for the
distinction between type definitions and runtime support.

`make fmt` and `make check-fmt` run `mdtablefix` (version 0.6.1, the same
release CI installs); install it once with
`cargo install --locked mdtablefix --version 0.6.1`. `make fmt` also runs
`markdownlint-cli2`, which `bun install` provides as a project dev dependency,
so no separate install step is needed. `.markdownlint-cli2.jsonc` sets
`"gitignore": true`, so `markdownlint-cli2` skips files that Git ignores
instead of linting generated or vendored Markdown.

## Day-to-day workflow

Prefer the Makefile targets where available:

- `make check-fmt`
- `make lint`
- `make markdownlint`
- `make spelling`
- `make test`
- `make all`
- `make build`

The normal contributor gate is:

1. `bun fmt`
2. `bun lint`
3. `bun check:types`
4. `bun run docs:check`
5. `bun test`

`make all` runs `check-fmt`, `typecheck`, `docs-check`, `lint`, `test`, and
`spelling` in the repository's preferred order, and is the gate CI runs. The
`lint` target runs the `biomejs` and `oxlint` sub-targets.

### The documentation gate

`make docs-check` is a zero-tolerance documentation gate. It runs TypeDoc
(`bun run docs:check`, configured by `typedoc.json`) over the package entry
point, `src/index.ts`, and fails on a single omission. It is not advisory:
`make all` depends on it, CI runs `make all`, and a warning is an error.

What it checks, over everything reachable from `src/index.ts`:

- **Every declaration carries a JSDoc block.** Enums, enum members, variables,
  functions, classes, interfaces, properties, methods, accessors, and type
  aliases all count. An undocumented property of an exported object type fails
  the gate just as an undocumented function does.
- **Every reference resolves.** A `{@link Foo}` naming something TypeDoc
  cannot resolve, or that resolves outside the documented surface, fails the
  gate.

It declares `typecheck` as a prerequisite, not merely a predecessor in the
`all` list, so the generated GraphQL types in `src/__generated__/` exist when
TypeDoc reads them even under `make -j` or after `make clean`. It runs with
`emit: "none"`, so a clean run writes no files.

Run it locally with:

```bash
make docs-check
```

A failure names the qualified symbol and the file it is declared in, so the
output reads as a work list.

#### How to document an export

Place a JSDoc block immediately above the declaration. For an object type,
document each field at its own field site rather than describing the shape in
the type's summary, because the gate checks the fields individually:

```ts
/** Command payload used to update benign repository metadata. */
export type UpdateRepositoryCommand = {
  /** Login of the account or organization owning the repository. */
  owner: string;
  /** Repository name within the owner's namespace. */
  name: string;
};
```

Three conventions follow from how TypeDoc and the Oxlint `df12` JSDoc rules
interact:

- **Do not destructure in an exported signature.** Oxlint's
  `df12/require-public-jsdoc` wants one `@param` per bound name, while TypeDoc
  binds a destructured parameter to a single name and warns that the rest are
  unused. Take the parameter whole, document it as `@param parts` plus nested
  `@param parts.owner` entries, and destructure in the body if you need to.
  `src/store/keys.ts` is the worked example.
- **Tag validation seams `@internal`.** The zod schema constants carry
  `/** … @internal */` blocks; their meaning is carried by the named output
  types, so `excludeInternal` keeps their field definitions out of the
  documented surface.
- **Map external symbols.** A `{@link}` to a type from a dependency cannot
  resolve into this package's documentation. Add it to
  `externalSymbolLinkMappings` in `typedoc.json` with the URL of the upstream
  documentation, as `FoundationSimulator` is.

`tests/docs-gate.contract.test.ts` asserts the chain that makes this a real
gate: that the CI job runs `make all` unconditionally, that `make all` depends
on `docs-check` after `typecheck`, that `docs-check` runs `bun run docs:check`,
and that `typedoc.json` still turns validation warnings into errors. Removing
any one of those links turns that test red.

### Dependency advisories

CI runs `bun run audit` after the gates, which wraps `bun audit` in
`scripts/run-audit.mjs` and fails on any advisory that
`security/audit-exceptions.json` does not cover. Almost every advisory this
repository sees is in a transitive dependency of the GraphQL code generator,
Express or the foundation simulator, so there is no direct dependency to bump.
The `overrides` block in `package.json` is how those are answered.

An override applies to every dependent package at once, so before adding or
raising one, check the range each dependent declares, not merely its major
version. A dependent that names an exact version is the case to watch: forcing
anything else on it silently replaces the version it asked for. Choose the
lowest version that clears the advisory and satisfies every declared range. If
no single version does, prefer upgrading the dependent that pins the vulnerable
version over forcing a version past its declared range.

The root audit ledger is empty. The minimatch 11.0.10 override clears
GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 and avoids GHSA-3924-r96c-gp9w.
Both TypeDoc and graphql-config still declare minimatch 10. The latter uses the
public matcher unchanged. TypeDoc 0.28.20 is pinned because its Bun patch
replaces the removed `matchOne` call with partial path matching. Undoing
pattern negation during traversal preserves the original positive row check.
Final file matching still honours negation.

Use a frozen Bun install to apply the patch. When upgrading TypeDoc, check
whether upstream handles minimatch 11 before dropping the patch and restoring
the caret range. Remove the override once both tools resolve safe versions
without it. Verify with `bun why minimatch`,
`bun test tests/tool-globs.test.mjs`, `make docs-check`, and `bun run audit`.

An expired or undated entry fails the gate, so an exception cannot outlive its
review.

Run `bun run audit` before pushing. When it reports something new, raise the
matching `overrides` entry rather than the direct dependency (unless the fix
needs a new major of the direct dependency, as `@graphql-tools/utils` 12 did),
run `bun install` to refresh `bun.lock`, and run `make test` afterwards because
an override changes what every dependent resolves to.

The `@graphql-tools/utils` override (12.0.3) is a deliberate exception to that
preference. GHSA-7mx3-vvmw-hjmv affects every release up to 12.0.0, and the
dependants in `bun.lock` (the GraphQL code generator, `graphql-yoga` and the
`@graphql-tools` packages) declare `^10` or `^11` at their locked versions.
Their current releases declare `^12.0.3`, but reaching them means re-resolving
about 250 packages, including 14 major crossings, which is out of scope for an
audit fix. Remove the override once Dependabot's routine updates have moved
those dependants to releases that declare `^12.0.3`; `bun audit` then still
passes.

An override only reaches tooling that resolves through `bun.lock`, so never
invoke a CLI as `bunx --package <name>@<version>`. That form installs a
standalone tree which re-resolves the exact transitive versions the named
release pins, so it keeps running vulnerable code even once `bun audit` is
green. Declare such tools as development dependencies and run them from
`node_modules` instead.

A tool that carries its own dependency graph, such as the pinned
`markdownlint-cli2` action in CI or a copy already on `PATH`, sits outside
`bun.lock` for the same reason. That is acceptable where the graph is pinned
and reviewed, but `bun audit` says nothing about it.

## URL derivation

The GitHub store is host-agnostic. Entity schemas preserve caller-supplied URL
fields, including explicit `null` where the GitHub shape allows it, but they do
not synthesize simulator-host URLs while parsing fixtures.

Request-derived URL policy is split across two layers:

- `src/http/request-url.ts` normalizes the configured `apiUrl` (including its
  API root), derives API and web base URLs from a request origin, and falls
  back to `SIMULACAT_GITHUB_API_URL` only when the request has no usable
  HTTP(S) host.
- `src/urls/` contains pure per-entity projectors for repository,
  organization, branch, ref, commit, issue, and pull request payloads.

New REST or GraphQL handlers should project URL-bearing payloads at the adapter
boundary instead of reading derived URL fields from the store. Relevant
coverage lives in `tests/request-url.test.ts`, `tests/urls.test.ts`,
`tests/rest-request-urls.test.ts`, and the request-host GraphQL coverage in
`tests/graphql.test.ts`.

Set `SIMULACAT_URL_OBSERVABILITY=1` or `true` to emit structured diagnostics
for request-derived URL handling. The associated Prometheus counter is
`simulacat_url_derivation_observations_total`; it keeps `event`, `transport`,
`outcome`, and `reason` labels bounded. Request IDs stay in logs only, and raw
hosts and fixture identifiers are excluded from metrics.

### Spelling policy

Run `make spelling` to enforce en-GB-oxendict spelling in tracked Markdown
prose and the shared phrase corrections. It runs the pinned
`typos-config-builder gate`, which regenerates `typos.toml` from the shared
Oxford dictionary and the narrow repository policy in `typos.local.toml`. Edit
the local policy, then run `make spelling` and commit the regenerated file
rather than changing generated entries by hand. The builder refreshes its
untracked dictionary cache only when the authoritative copy is newer. Bump the
pin by changing `TYPOS_CONFIG_BUILDER_VERSION` in the `Makefile`.

The following diagram summarizes the current Makefile quality-gate flow:

```mermaid
flowchart LR
  Developer[Developer] --> make_all[make all]

  make_all --> check_fmt["check-fmt (Biome format-only check)"]
  make_all --> typecheck["typecheck (bun run check:types)"]
  make_all --> docs_check["docs-check (TypeDoc notDocumented gate)"]
  make_all --> lint[lint]
  make_all --> test["test (bun run test)"]
  make_all --> spelling["spelling (shared en-GB-oxendict policy)"]

  lint --> biomejs["biomejs (bun run lint)"]
  lint --> oxlint["oxlint (bunx oxlint .)"]

  biomejs --> biome_rules[Biome maintainability rules]
  oxlint --> oxlint_rules[Oxlint built-in and df12 plugin rules]
  biome_rules --> gates[Function length, parameters, and cognitive complexity]
  oxlint_rules --> gates
  oxlint_rules --> jsdoc_gates[McCabe complexity, nesting depth, complex conditionals, and JSDoc gates]
```

Caption: The `make all` target runs format checking, type-checking, the TypeDoc
documentation gate, linting, tests, and spelling. Linting is delegated to the
`biomejs` and `oxlint` sub-targets; Oxlint now owns the syntax-aware
maintainability and JSDoc gates that were previously prototyped outside the
Makefile.

## Linting rules

`make all` runs Biome and Oxlint as maintainability gates. The Oxlint toolchain
is pinned in `package.json` and its plug-ins are recorded in the
[Linting strategy ADR][adr-linting]. Type-aware Oxlint rules use the
`oxlint-tsgolint` backend, which is installed as an exact dev dependency and
recorded in that ADR's component table. Biome enforces exact rules where it has
native support:

- `complexity.noExcessiveLinesPerFunction`: functions may not exceed 70 lines,
  counting blank lines.
- `complexity.useMaxParams`: functions may not take more than 4 parameters.
- `complexity.noExcessiveCognitiveComplexity`: functions may not exceed
  cognitive complexity 8. This is an additional readability guard, not a
  substitute for McCabe/C90 complexity.

Oxlint covers the complexity contracts that require syntax-aware analysis:

- `complexity`: functions may not exceed McCabe/C90 cyclomatic complexity 8.
  The rule uses `{ "max": 8, "variant": "classic" }`, where `classic` is
  Oxlint's McCabe variant.
- `max-depth`: blocks may not nest deeper than 3 levels.
- `df12/complex-conditional`: branch predicates may not contain more than 1
  logical operator. The local rule counts `&&` and `||`, includes ternary
  predicates, and excludes `??` by default.

The local `tools/oxlint-plugin-df12` plugin also splits JavaScript
documentation (JSDoc) enforcement into separate Oxlint rules:

- `df12/require-public-jsdoc`: exported functions need a usage-oriented
  description, `@param` entries for named parameters, `@returns` where a value
  is returned, and `@throws` or `@rejects` when errors can escape.
- `df12/require-private-jsdoc`: private/internal top-level functions need a
  concise one-line JSDoc summary.
- `df12/require-module-jsdoc`: JS/TS files must start with a module-level
  JSDoc block containing `@file`.

Existing documentation debt is isolated in `.jsdoc-baseline.json` as per-symbol
entries. Do not add new entries for new code; remove baseline entries as those
functions receive complete JSDoc.

Oxlint also loads two JavaScript plug-ins. The built-in `unicorn` plug-in is
enabled with every supported rule at `error`; the only exception is
`unicorn/no-null`, which is disabled because the GitHub API contracts require
`null` in nullable fields. `ai-deslop` contributes the `deslop/*` evidence
rules, including:

- `deslop/require-safety-comment-for-type-assertion`: a non-constant type
  assertion needs a nearby comment containing `SAFETY:` that states the
  invariant the compiler cannot see.
- `deslop/no-runtime-typeof`: ad hoc `typeof` narrowing is rejected; parse at
  the boundary with a schema or a named type guard instead.
- `deslop/no-unknown-parameters` and `deslop/no-unknown-returns`: function
  contracts must name their types rather than accept or return `unknown`.
- `deslop/no-array-filter-map`: combine adjacent `filter` and `map` passes
  with `flatMap`.

The two plug-ins can flag the same construct. Rewrite the call site to the form
both accept, preferring the `unicorn` spelling when the two disagree. The
[Linting strategy ADR][adr-linting] records the pinned versions and the
conflict decisions.

The local plugin keeps the maintainability contract in the same Oxlint process
as the complexity rules. `eslint-plugin-jsdoc` is a broader ESLint ecosystem
dependency, but this repository does not run ESLint; the local rules enforce
the project-specific public/private/module split without adding another parser,
runner, or suppression syntax.

Non-compliant examples:

```ts
export function convert(owner: string, repo: string, ref: string, sha: string, mode: string) {
  if (owner) {
    if (repo) {
      if (ref) {
        if (sha) {
          return mode;
        }
      }
    }
  }
}
```

Compliant examples:

```ts
/**
 * Converts a repository ref into a stable display label.
 *
 * @param input Repository ref details.
 * @returns A label suitable for REST and GraphQL responses.
 */
export function convert(input: RepositoryRefInput): string {
  if (!isCompleteRef(input)) {
    return input.mode;
  }

  return formatRefLabel(input);
}
```

### Suppressing lint violations

Prefer refactoring to suppression. When a suppression is unavoidable, include a
short reason that explains why the exception is narrower than changing the rule.

Biome inline suppression:

```ts
// biome-ignore complexity.useMaxParams: Adapter signature mirrors upstream API.
```

Oxlint inline suppression:

```ts
// oxlint-disable-next-line complexity
```

JSDoc checker suppression:

```ts
// oxlint-disable-next-line df12/require-public-jsdoc -- Legacy adapter is documented at the call site.
```

The package publishes an ESM library surface, but the build intentionally keeps
`dist/index.cjs` for both `bin/start.cjs` and `bin/seeded.cjs`. These launchers
run under Node without transpilation.

### Running the simulator directly

The simulator can be started directly from the CLI entry point after the build
artefacts exist:

```bash
node bin/start.cjs
```

`bun bin/start.cjs` works too when Bun is preferred as the launcher.

The listening port defaults to `3300`. That value can be overridden with the
`PORT` environment variable:

```bash
PORT=8080 node bin/start.cjs
```

Run `make build` first because both launchers load `dist/index.cjs`. To test
the installed `simulacat-core-seeded --seed seed.json` command from a checkout,
run `node bin/seeded.cjs --seed seed.json`. It ignores `PORT`, binds to
`127.0.0.1` on an OS-assigned port and reports the URL in a JSON listening
event. See the
[five-minute harness](users-guide.md#five-minute-typescript-harness) for the
seed format and shutdown sequence.

## Testing expectations

Changes to behaviour should come with a targeted regression test.

- REST helpers belong in unit tests under `tests/*`.
- GraphQL pagination and conversion logic should be covered with focused unit
  tests when possible.
- Route-level behaviour should be covered by integration tests that assert both
  status codes and response shapes.
- Repository-owned entity invariants should use property tests with
  `fast-check` when the behaviour covers a range of owners, repositories, refs,
  SHAs, numbers, or ordering combinations.
- Write-path adapter tests should cover request-body parsing and command
  construction separately from pure reducer tests so Zod stays at the boundary.
- REST and GraphQL integration tests start local simulator servers. In
  restricted sandboxes these tests may need elevated local port-binding
  permission; do not run them in parallel with other gates.

### Early repository-owned entities

Refs, commits, issues, and pull requests are first-class store slices. Keep new
logic for their identity, lookup, and relation policy in schemas, key helpers,
selectors, and shared actions. REST and GraphQL adapters should call those
helpers rather than re-deriving owner/repo keys locally.

The current entity model is intentionally narrow. It supports early read
surfaces for refs, commits, issues, and pull requests. Do not expand it into
reviews, labels, timelines, mergeability, checks, or actor-aware permissions
without updating the relevant roadmap item and design documentation.

### Shared write actions

Shared write behaviour belongs under `src/store/actions/`. Keep the pure domain
reducer in an entity-specific module that imports only types and pure helpers;
parse request bodies with Zod in the adapter layer before building commands,
put starfx-specific thunk construction in the adapter module, and call an
application use case from REST or GraphQL adapters. Route handlers should
validate lookup conditions, build commands, call the use case, and shape the
response.

When updating table entities, prefer preserving operations such as table `add`
for whole-entity upserts. `set` replaces the entire table and should only be
used when that full replacement is deliberate.

Repository-write observability in `src/store/repository-observability.ts` is
limited to PATCH/write boundaries; repository GET handlers remain read-only.
`simulacat_repository_write_observations_total` contains only bounded PATCH
outcomes: `success`, or `not-found` with `missing-repository` or
`unshaped-repository`. The counters are process-local and use a synchronous
no-`await` read-modify-write operation. That increment is atomic with respect
to JavaScript callbacks in the current single-event-loop Bun/Node runtime, but
counters are not shared across processes. A Worker-thread or shared-memory
runtime requires a redesign using `worker_threads`, `SharedArrayBuffer`, or
another shared-memory primitive, as tracked by
[issue #14](https://github.com/leynos/simulacat-core/issues/14).

### Request actors

The modules under `src/http/actors/` share actor parsing across REST and
GraphQL. The public entry point remains `src/store/actors.ts`.
`requestActorMiddleware()` runs before caller `extendRouter()` /extension
routes and before built-in local routes such as `/graphql`; it is installed by
the API router composition and does not directly govern OpenAPI handler
mounting. It then attaches `req.simulacatActor` with the parsed actor,
diagnostics and optional request ID. Protected listeners omit that ID. Plain
`extendRouter()` routes can read that context with `getActorContext(request)`
when raw actor details are needed.

GraphQL Yoga builds the same `SimulacatRequestActor` context shape from Fetch
headers using `buildActorContext`, and `Query.viewer` resolves the selected
user through `requireGraphQLUserActor()` and `requireUserActor()`. REST and
GraphQL agree when given equivalent explicit user actor headers. With only a
mapped synthetic Bearer credential, REST selects the seeded user and GraphQL
remains anonymous. The GraphQL adapter reads the original headers independently
of the actor attached by the Express middleware.

OpenAPI extension handlers should not depend on router middleware ordering.
They should call `requireRestUserActor(request, simulationStore, surface)`,
which uses middleware-attached context when present and falls back to
rebuilding the same actor context from request headers. That helper selects the
authenticated user and emits the same resolution, selection, and
authentication-failure observability as built-in `/user` handlers.

New actor-aware behaviour should add focused unit tests for parser or resolver
invariants and route-level tests for observable REST or GraphQL contracts. Use
`fast-check` when a parser or key format must hold across a range of generated
values. Do not add real credential validation, permission checks, or GitHub App
cryptography under the request actor helper; those are separate authorization
slices. A first-class GraphQL schema or resolver extension hook does not exist
yet, so GraphQL extension should remain future roadmap work rather than being
hidden inside the request actor helpers.

Actor observability uses listener-local counters in
`src/http/actors/observability.ts`. The request actor middleware records one
parse outcome per inbound HTTP request. REST and GraphQL handlers record
store-resolution outcomes, resolved actor selections, and authentication
failures at their transport boundaries when they opt into actor-aware
behaviour. The observability adapter calls
`src/http/actors/resolution-outcome.ts` to classify the parsed actor against
the resolved fixture. For example, an app with no matching installation yields
`unresolved` with reason `unmatched-app`. The classifier has no logging or
counter side effects.

The built-in `GET /metrics` route exports those counters in Prometheus text
format as `simulacat_actor_observations_total`. Metric labels are bounded to
event, actor kind, outcome, source, and reason. Request IDs and actor names
stay out of metrics to avoid high-cardinality series. Production monitors
should alert on sustained increases in `event="rest-authentication"` or
`event="graphql-authentication"` with `outcome="failure"` compared with the
local request baseline. Treat spikes as authentication-contract regressions or
caller misconfiguration until the corresponding structured logs show an
expected rollout or test workload.

Set `SIMULACAT_ACTOR_OBSERVABILITY=1` or `SIMULACAT_ACTOR_OBSERVABILITY=true`
to emit the same actor observations as structured JSON debug lines on stderr.
Each line includes `component: "simulacat.actor"`, the event name, actor kind,
outcome, source or surface where applicable, a non-sensitive actor label, and
the inbound `x-request-id` or `x-correlation-id` value when present. Each
listener captures the setting at construction. Protected listeners disable
these diagnostics. Standalone calls without a listener retain a separate
compatibility counter. Only those tests need `resetActorObservationCounters()`.

Further reading: the actor-at-the-boundary and protocol-adapter guidance lives
in
`docs/mocking-services-with-simulacrum-actors-and-stable-keyset-connections.md`
§4 and §8.

### Gherkin feature scenarios

Feature files live under `features/` and are loaded by
`tests/cross-owner-identity.features.test.ts` through
`@aboviq/bun-test-cucumber`'s `loadFeatures()` helper. Step definitions live in
`tests/**/*.steps.ts`; `test-plugins.ts` registers that pattern through Bun's
test preload configured in `bunfig.toml`.

`bun test` and `make test` run the Gherkin scenarios alongside the normal unit
and integration tests. Keep feature files focused on user-visible behaviour,
and keep pure helper invariants in regular Bun tests.

### Executable guide examples

Every fenced example in the users guide has an immediately preceding
`tested-example` marker. The shared loader in
`tests/support/documented-examples.ts` reads the current Markdown and rejects
missing, duplicate, or malformed markers and unclosed fences. Add a stable
identifier and an execution handler when adding an example; the integration
test rejects differences between the guide and handler inventories.

`tests/documentation-examples.test.ts` executes all guide examples, while
`features/documentation-examples.feature` exercises the quick start through the
same executor. Both pack the checkout and install its archive in an owned
consumer under `~/.cache/simulacat-core-documentation-examples`, outside the
checkout. They type-check the extracted TypeScript against the package
declarations and exercise real local HTTP endpoints. Example compilation
follows the project's strict options and its existing `skipLibCheck` policy for
dependency declarations. A negative control checks that an invalid call to the
installed public API fails compilation. The BDD setup hook has a separate build
timeout; existing scenario timeouts remain unchanged. Run `make test` to
validate this contract, including fixture cleanup.

The consumer runs the `installed-seeded-server` example through its
`seeded-demo` package script so the installed executable is on `PATH`.
`tests/support/installed-launchers.ts` supplies the probes for legacy port
selection, seed rejection, bind failure and the socket address at readiness.

#### Example process lifecycle and evidence

The example harness installs the packed checkout into a temporary consumer under
`~/.cache/simulacat-core-documentation-examples`. It resolves the checkout and
cache paths before verifying that the consumer is outside the checkout, and
owns removal of that consumer directory. Its child-process adapter captures
stdout, stderr, exit status, and the separate stdio-close result. These modules
describe test infrastructure, not the published package API. See the
[fixture factory][fixture], [cache guard][fixture-location],
[process adapter][child-adapter], and [shutdown types][shutdown-types].

`OwnedProcessTarget` exposes lifecycle snapshots, the close promise, event
subscriptions, owned-group signalling, and parent-pipe release.
`ShutdownScheduler` supplies monotonic `now()` and cancellable `schedule()`
operations. These ports let tests control time and process events without
spawning real children.

The defaults allow 3 seconds for graceful `SIGTERM` termination, 2 seconds
after forced `SIGKILL`, and 2 seconds for ordinary post-exit pipe closure. A
forced stop keeps one deadline for both process exit and pipe closure. The
harness signals only a factory-owned live child whose positive integer process
ID matches its process-group ID; it never signals after exit, close, or a child
error. Parent pipes are released only after exit; shutdown returns the captured
output and close result. Every wait cancels its timer and removes its listener
when it finishes. The [shutdown state machine][shutdown-state] contains the
phase-specific failure details.

Each command receives its full `timeoutMs` command execution allowance. Expiry
starts separately bounded shutdown, which completes before timeout is reported.
Failure reporting may therefore take longer than the allowance; it is not a
hard total-return deadline.

Fixture cleanup is idempotent per owner: concurrent callers share one
operation, which awaits shutdown and then attempts directory removal even if
shutdown fails. It records the shutdown and removal phases and preserves a
single phase error or both errors in an `AggregateError`; see the
[cleanup coordinator][cleanup]. Separately, each test creates its observation
collector before fixture preparation. Installation and handler completion are
recorded only after their awaited work, alongside actual command and HTTP
outputs. The [observation oracle][oracle] compares completed handlers with the
selected source fences in document order rather than trusting a returned
identifier list, checks each required captured output, compares the generated
startup program byte-for-byte with its source fence, and fetches the repository
from the live server. This independent evidence catches cases where an example
appears to complete but its source, output, or running service differs from the
documented contract. When changing these contracts, update the ports, adapter,
and independent model together. Retain named fault regressions and generated
parser and shutdown cases; update the source-driven integration and BDD tests
as needed. Run `make test`, the required code gates, and documentation checks.

[fixture]: ../tests/support/documented-example-fixture.ts
[fixture-location]: ../tests/support/documented-example-fixture-location.ts
[child-adapter]: ../tests/support/documented-example-child.ts
[shutdown-types]: ../tests/support/documented-example-shutdown-types.ts
[shutdown-state]: ../tests/support/documented-example-shutdown.ts
[cleanup]: ../tests/support/documented-example-cleanup.ts
[oracle]: ../tests/support/documented-example-observations.ts

## Verifying ref policy

The schema and readers share `src/store/entities/ref-name.ts`. The schema uses
`normalizeRefName`, GraphQL uses `refLookupName` and the REST adapters pass a
decoded string to `refLookupNameFromRestPath`. The kernel has no transport
dependencies. Its REST spelling rule is part of the lookup agreement theorem.
Keep HTTP decoding and status mapping in the readers.

The CI `prove` job runs `make prove` and reports isolated tool advisories with
`bun run report:audit` in `tools/prove`. The advisory report is non-blocking.

Use Bun 1.3.11, Node, .NET 8 and Dafny 4.11.0 for `make prove`. This gate
installs LemmaScript 0.6.23 in `tools/prove` from its frozen lockfile. It
rejects a false postcondition, invokes slow verification and checks fresh
results against `proofs/expected-targets.json`. To regenerate the ref companion
after changing the kernel, run these commands from the repository root.

```bash
(cd tools/prove && bun install --frozen-lockfile --ignore-scripts)
tools/prove/node_modules/.bin/lsc regen --backend=dafny src/store/entities/ref-name.ts
```

LemmaScript generates `proofs/src/store/entities/ref-name.dfy.gen` as the merge
ancestor. It omits the TypeScript module documentation. Keep that file
unchanged and maintain the proof description in `ref-name.dfy`. Review the
generated ancestor and maintained proof together. Resolve any recovery files
before staging the reviewed pair. The gate rejects unstaged proof changes so
that regeneration cannot silently change the baseline.

```bash
git add proofs/src/store/entities/ref-name.dfy{,.gen}
make prove
```

The verifier covers string policy under JavaScript UTF-16 semantics. Run
`make test` to check the schema and both transports.

## Maintaining fixture scenarios

The composer in `src/fixtures/` parses each operation before asking a pure
planner for a candidate state. It publishes only a successful plan. Once the
callback exits, the composer closes, parses the resulting input, converts it
and checks every relationship. Keep HTTP adapters and runtime actions outside
this module.

Limit imports in `src/fixtures/` to fixture modules, `store/entities` and its
entity modules, `store/keys`, `zod` and `node:crypto`. From `store/actors.ts`,
import only types and the named `requestActorHeader` constant. Avoid runtime
namespace and default imports, side-effect imports, dynamic imports, `require`
and re-exports of that module. Run `tests/fixture-boundaries.test.ts` to check
these restrictions.

When adding an entity kind, define its input schema and handle, implement a
planner and wire it into the transaction. Update the production integrity check
and the independent test oracle in `tests/support/fixture-integrity-oracle.ts`.
Add generated calls, a corruption that each oracle must reject, type checks and
a public read through the simulator. Use the shared property seed for
reproducibility.

The issue and pull request planners both call `allocateRepositoryNumber` to
collect numbers from both tables and reject invalid integers. The
`allocateNumber` kernel in `src/store/entities/numbering.ts` finds the
successor of the maximum or checks an explicit request. Both kernels run under
the [same proof gate](#verifying-ref-policy). The `--slow` flag matters because
a larger manifest timeout can otherwise select generation checks alone. The
proofs cover the translated kernels. Schema validation, projection to integers,
the composer, generated code translation and server behaviour remain outside
those theorems.

After changing a kernel, regenerate from the repository root. For example, to
update the allocator, run the following commands.

```bash
(cd tools/prove && bun install --frozen-lockfile --ignore-scripts)
tools/prove/node_modules/.bin/lsc regen --backend=dafny src/store/entities/numbering.ts
```

Review the merged proof and its generated ancestor `numbering.dfy.gen`
together. Resolve conflicts in the maintained proof, retain its obligations,
and update `proofs/expected-targets.json` when targets change. Resolve recovery
files, then stage the reviewed baseline and check for drift.

```bash
git add proofs/src/store/entities/numbering.dfy{,.gen} proofs/expected-targets.json
make prove
```

Repeat the mutation controls in the
[ExecPlan](execplans/1-3-2-actor-aware-fixture-builders.md) on scratch copies.
See [ADR 0004](adrs/adr-0004-lemmascript-proof-boundary.md) for the trust
boundary.

## Regenerating bundled assets

### GraphQL resolver types

```bash
bun run generate
```

This refreshes `src/__generated__/resolvers-types.ts` from the bundled GraphQL
schema.

### GitHub REST schema

```bash
bun run sync:schema:rest
```

This downloads the latest upstream REST description into `schema/`.

## Documentation expectations

When public APIs or behaviour change, update the matching documentation in the
same branch:

- `README.md` for user-facing guidance
- `docs/api-reference.md` for surface-level API details
- `docs/architecture.md` for structural changes
- `docs/developers-guide.md` for contributor workflow changes

All prose should use en-GB-oxendict spelling and wrap at 80 columns.

## Shared developer standards

The [documentation style guide](documentation-style-guide.md) defines the
writing conventions for project documentation. The
[complexity and refactoring guide][complexity-guide] provides strategies for
simplifying code; the linting rules above remain the repository's enforced
thresholds.

Use the [repository layout](repository-layout.md) to locate implementation and
test files, and the [documentation contents](contents.md) to find the relevant
reference before changing a public contract.

[complexity-guide]: complexity-antipatterns-and-refactoring-strategies.md
[adr-linting]: adrs/adr-0001-linting-strategy.md
[typescript-lib]: https://www.typescriptlang.org/tsconfig/lib.html

## Comment simulations

`simulation()` in `src/index.ts` enables the comment routes when the caller
supplies `comments`. It validates transport controls with
`src/rest/comment-options.ts` and passes only the two seed collections to the
store. `src/extend-api.ts` registers the routes from `src/rest/comments.ts`
directly on the foundation router. The following paths are relative to the
configured API root.

| Method | Route                                                      | Purpose                        |
| ------ | ---------------------------------------------------------- | ------------------------------ |
| GET    | `/repos/:owner/:repo/issues/comments/:id`                  | Read an issue comment.         |
| GET    | `/repos/:owner/:repo/issues/:number/comments`              | List issue comments.           |
| POST   | `/repos/:owner/:repo/issues/:number/comments`              | Add an issue comment.          |
| GET    | `/repos/:owner/:repo/pulls/comments/:id`                   | Read an inline review comment. |
| GET    | `/repos/:owner/:repo/pulls/:number/comments`               | List review comments.          |
| POST   | `/repos/:owner/:repo/pulls/:number/comments/:root/replies` | Reply under a review root.     |

### Persistence and fault ordering

`src/store/index.ts` calls `src/store/comment-seeding.ts` before constructing
the tables and again after applying caller extensions. The second check catches
references invalidated by replacement tables, such as a comment whose author no
longer exists.

`src/store/comments.ts` defines separate issue and review ID spaces. The domain
rules in `src/store/comment-domain.ts` check the author, repository and
discussion against the model from `src/store/comment-model.ts`. Review replies
reference a top-level comment on the same pull request. The shared creation
action in `src/store/actions/comment.ts` revalidates against the current store
because direct commands bypass HTTP validation and the tables can change
between request validation and dispatch.

`src/store/comment-query.ts` filters strictly after `since`, orders by update
time and then ID, and selects a zero-based window using epoch milliseconds. The
REST adapter maps one-based pages to offsets and limits, adding a next link
only when another row exists. The router in `src/rest/comments.ts` delegates
GET requests to `src/rest/comment-read-handlers.ts` and POST preparation to
`src/rest/comment-write-request.ts`. This keeps authentication and draft
validation out of the read path. Both paths use the same target checks in
`src/rest/comment-route-context.ts`, whose projection helper calls
`src/rest/comment-projection.ts` to turn stored rows into GitHub response
fields. Canonical ownership changes the parent and web links while the
comment's own API URL stays local.

Writes require an authenticated user. `src/middleware/bearer-resolver.ts`
checks the synthetic mapping only when no explicit actor header is present.
Even an invalid explicit header takes precedence. The middleware accepts a
mapped user as a `RequestActor` directly, without synthesizing a header. After
request validation, `src/rest/comment-faults.ts` reserves the first matching
rule before the write can yield. A before fault skips persistence. An after
fault returns its error after `dispatchWrite` commits the row. The fixture
clock controls both write timestamps and the HTTP Date header.

### Diagnostics and public entry points

`src/http/comment-routes.ts` shares route templates with the observer.
`src/middleware/request-observation.ts` exposes `createRequestLog` through the
package entry point. Its events include only the sequence, method, route
template and status. `src/middleware/protected-requests.ts` handles parser
failures in that same sequence. The protected store registers a payload-free
action so foundation never records the raw request.

`src/middleware/upstream-debug.ts` checks upstream tracing at startup. The
composition root passes an explicit actor telemetry policy to REST and GraphQL.
Protected contexts omit request identifiers. Store owner projection types live
in `src/store/owner-types.ts` and retain their exports through
`src/store/index.ts`.

## Comment dispatch and metrics

GET handlers receive discussion queries and projection settings.
`src/store/comment-operations.ts` binds those queries to a snapshot. It uses
`src/store/comment-repository.ts` to read the live StarFX tables and reserve
IDs separately for issue and review comments. Each listener owns its allocator.

`src/rest/comment-write.ts` orders validation, fault selection and persistence.
The comment routes return a fixed JSON error for unexpected exceptions so that
Express cannot include private exception text in responses or logs. If
validation or persistence throws, the finish listener counts one
`write-failure`. Otherwise the write operation returns a classified outcome and
preserves configured fault statuses. The HTTP adapter in `src/rest/comments.ts`
chooses the public error message and maps the other outcomes to status codes.
The operations adapter sends writes through `src/store/comment-dispatch.ts`,
which attaches a typed, non-enumerable result port to each StarFX action
envelope. The command carries data only. Dispatch can complete even when a
thunk rejects a duplicate, so the adapter requires an explicit success result
and reselects the same stored row before the route can send HTTP 201.

An unset port means the action supplied no result (`unset-result`). A failed
read-back means the store could not confirm persistence (`write-failure`). The
REST adapter returns HTTP 500 for both without exposing the command. A
conflicting direct write must produce HTTP 409 even with identical content. The
duplicate check assumes a single StarFX task owns the check and update. It
gives no cross-process uniqueness guarantee.

The HTTP adapters under `src/http/actors/` own header parsing, environment
settings and debug output. `src/store/actors.ts` preserves existing imports.
Listener wiring injects the diagnostic policy. Standalone helper callers
without an injected policy retain the original process-local counter interface
for compatibility. The default observer on `requireUserActor` preserves the
existing resolution, selection and authentication counters. Callers can inject
another observer. Listener debug policy is fixed at construction. Standalone
helpers continue to read the environment for each event.

The composition root in `src/extend-api.ts` captures the debug flag and passes
it and a logger to `createActorTelemetry`. The compatibility adapter in
`src/http/actors/legacy-telemetry.ts` serves only callers without listener
telemetry. The formatter in `src/http/actors/metrics.ts` renders either set of
counters. A rejected comment author triggers `observeAuthenticationFailure`
with a fixed route template. This keeps identifiers out of Prometheus labels.

The REST adapter uses `commentBodySchema`, a projection of the store schema,
before consulting fault rules. Empty bodies therefore fail at every entry
point, including direct dispatch and replacement seed tables.

`src/extend-api.ts` creates one recorder per listener through
`src/http/comment-metrics.ts` and injects it into the comment handlers. The
recorder counts completed writes by family and outcome, isolates failures in
synchronous observation callbacks and renders both counters for `GET /metrics`.
Never add paths, logins, token values, request bodies or exception strings as
metric labels. Run `bun test tests/comment-boundaries.test.ts` to check read
isolation and the metrics contract.
