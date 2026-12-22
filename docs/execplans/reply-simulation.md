# Simulate issue conversations and review replies over REST

Status: IMPLEMENTED

## Purpose / big picture

A client can read seeded GitHub comments, post as a known user and discover
whether a failed request stored a reply. Run the HTTP tests below against a
fresh local server. A second client can read exactly one stored reply after a
simulated lost acknowledgement. Rentaneko exercises this with the real
`vk reply` executable independently.

## Constraints

Keep simulation defaults, package entry points and actor precedence intact. Use
synthetic credentials only. Never log headers, raw URLs, request bodies or
tokens. No new service, registry publication, vk dependency or client-specific
branch. Keep code files within 400 lines and use the existing Bun toolchain.

## Tolerances (exception triggers)

Against `167a0bd`, stage intended files and run
`git diff --cached --numstat 167a0bd`. Count additions plus deletions by whole
file. Exclude all ExecPlans from lines and file counts. Count executable
source, scripts, tests and features as code (60 files, 8,000 lines), settings,
schemas, manifests and locks as configuration (12 files, 2,500 lines), and
remaining prose as documentation (12 files, 1,800 lines). No generated
exemptions. These independent ceilings allow six routes with action, store and
test modules, fixture collections, build changes and guide examples, with
roughly half reserved for boundary cases and review. Stop at a ceiling, a new
runtime dependency, a breaking interface or design conflict. Mark BLOCKED,
record affected requirements, options and trade-offs and seek direction.

## Risks

Generated handlers can return plausible canned data. Read back a fresh unique
body, compare different servers and check the recorded route. A real client
checks canonical GitHub links even on loopback. Separate transport from
resource identity. Reserve faults synchronously to prevent double consumption.

## Progress

- [x] Address draft review by persisting comments through StarFX, protecting
  foundation logs and covering parser failures and nested replies over HTTP.

- [x] 2026-12-20 18:47 UTC. Inspected store, adapters and client contract.
- [x] Logisphere review complete. Conditions incorporated below.
- [x] Implement six routes, seed validation, authentication, paging and faults.
- [x] Focused HTTP suite passed with 26 cases and 91 assertions.
- [x] Re-run all five vk cases after the router refactor.
- [x] Exercise the published example and bounded observation history.

- [x] 2026-12-21. Core `c81a7b8` passed `make all` (602 tests), Markdown
  lint, Nixie, audit, build, CodeScene and hosted verification.
- [x] 2026-12-21. Rentaneko `311c655` pinned that revision and passed the
  live suite and five scenarios using the real vk binary.

- [x] 2026-12-21. At `cba1fb2`, `tests/comment-completion.test.ts` confirmed
  that raw StarFX dispatch returns no result on creation or rejection.
- [x] 2026-12-21. At `f0be22c`, `src/rest/comment-write.ts` classified write
  outcomes separately from HTTP status and message mapping in
  `src/rest/comments.ts`.
- [x] 2026-12-21. At `5c67ad5`, `tests/comment-read-isolation.test.ts` and
  `tests/comment-boundaries.test.ts` covered direct and HTTP reads, including
  their effects on identifier allocation, fault budgets and write counters.
- [x] 2026-12-21. Core `make all` passed 606 tests at
  `5c67ad5c76b1f6c49f2aaf0ac80ae1c9e4e7868f`.
- [x] 2026-12-21. Rentaneko `cab1ea3` pinned that Core revision and passed
  its full gates, 14 live simulator cases and five real `vk` scenarios.
- [x] 2026-12-22. Isolate actor telemetry dependencies and verify that
  comment HTTP 401 responses report authentication failures.
- [x] 2026-12-22. Enforce a shared non-empty body rule for seeds, direct
  commands and REST writes. Verify that REST still returns HTTP 422.
- [x] 2026-12-22. Reproduce both invalid writes before the change. The
  seed and direct action tests now pass alongside the HTTP 422 test.
- [x] 2026-12-22. At `c0d4f8aa29adb9414b1bab8e04988ce4d5cd96d8`,
  `make all` passed 610 tests. Markdown lint, Nixie, audit, build, CodeScene
  and the CLI review passed. Repeat the consumer checks against this pin.
- [x] 2026-12-22. Rentaneko passed all 14 live simulator tests and the
  five real vk scenarios with Core `c0d4f8a` after a frozen install.
- [x] 2026-12-22. Separate read handlers from write preparation and move
  actor adapters under `src/http/actors/`. Preserve the public re-exports.
  Verify listener telemetry with a controlled environment read.

- [x] 2026-12-22. Reproduce the missing failure count when validation
  throws. Core `b90fd5e` records one failure. All 612 tests, Markdown, Nixie,
  audit, build, CodeScene, CLI review and hosted verification passed. Rentaneko
  `e4e3470` passed 14 live cases and all five real vk scenarios.

## Surprises & discoveries

The client sends only Bearer credentials. The default actor parser accepts
three simulator headers and otherwise selects anonymous. The existing
`GET /user` must resolve the same identity as a subsequent write.

## Decision log

On 2026-12-22, the Unit Architecture review prompted a repair. Keep the StarFX
result port because dispatch alone cannot report the outcome. Inject actor
counters, the debug setting and logger at the listener boundary, isolate
standalone compatibility state and separate Prometheus rendering. Route comment
authentication failures through the injected REST observer. The Domain
Architecture follow-up moves the body constraint into the shared comment schema
so every entry point rejects an empty string.

On 2026-12-21, require command confirmation and a stored-row identity check
before HTTP 201. A competing identifier returns HTTP 409. Missing results
(`unset-result`) and unconfirmed persistence (`write-failure`) return HTTP 500.
The [write decision](../adrs/adr-0003-comment-write-outcomes.md) records why
StarFX dispatch completion alone cannot establish success.

On 2026-12-20, leave issue 156 to PR 161 and general fixture builders to the
parallel 1.3.2 work. Use raw validated rows and focused comment fixtures. Adopt
bounded recording and ordered reservations from draft PR 159, RFC 0001 at
`2f82b8b5`, without introducing a control server. The user authorized execution
after review. No separate approval pause applies.

The first CLI review identified public API links in local fixtures. Ensure
`url` always points at the local server, including its API root. Opt into
`canonicalOwnership` in the vk fixture only, since vk checks the ownership and
web fields against GitHub before permitting a reply.

## Outcomes & retrospective

The listener telemetry test observed no environment reads during creation or
use and detected the deliberate control read.

Core `c0d4f8a` passed 610 tests on 2026-12-22. The corrected body schema
rejects empty comments at all three boundaries. Both comment families record
HTTP 401 failures with bounded route labels. The existing standalone actor API
retains its behaviour. Hosted review of this change remains a merge
prerequisite.

On 2026-12-21, Core `5c67ad5` passed 606 tests under `make all`. The suite
covered the dispatch return contract, HTTP outcome mapping and read isolation.
Rentaneko `cab1ea3` passed the full gates and 14 live simulator cases against
that pin. The real `vk` binary passed preview, issue replay on page two, inline
reply, refusal before storage and recovery after storage. These results precede
the 2026-12-22 telemetry and body validation changes.

Diff positions, reactions, thread resolution, GraphQL comment operations and
general fixture builders remain open. The corresponding broader roadmap items
remain unchecked.

## Context and orientation

At `ea2ea4b`, `src/index.ts` parses the input to `simulation` with
`githubInitialStoreSchema` in `src/store/entities.ts`. The store composition in
`src/store/index.ts` provides selectors and actions. Follow the repository
write path in `src/rest/repository-patch.ts` and `src/store/actions/`.
`src/rest/index.ts` registers operations and `src/rest/actor-context.ts`
selects users. The completed 1.3.1 plan anticipated 12 source files and 500 net
non-test lines for one demonstrator. No comparable repeated increases were
found. This slice also needs two seed families, controls, concurrent requests,
feature coverage and documentation for downstream callers.

## Conformance basis

Use `docs/roadmap.md`, `docs/architecture.md`, ADR 0001 on linting and the
shared actions delivered in 1.3.1 at the above base. No separate approved terms
of reference govern this slice. EP-M1 evidence A covers focused 1.3.2, 8.2.1,
7.1.1, 7.2.1 and 7.3.1 examples. B covers 9.5.1. C covers 9.3.2 and 9.3.3.
Leave broader prerequisites and tasks open, including reactions, diff
positions, resolution, GraphQL and general controls. The validation client is
vk at `26117afb`, especially `src/reply/api/parse.rs`.

## Verification plan

### Abstract model

Each server owns rows indexed by repository, family and ID, associated with one
discussion number. An inline row has either no parent or a root in the same
pull request. A request reserves at most one rule, then refuses, commits
normally or commits and returns an error. A commit becomes visible before the
response.

### Invariants and lemmas

A requires a unique ID and stable author, body and root on subsequent reads.
Resolving the target within its repository before appending prevents replies
crossing discussions. B requires concatenated static pages to equal the ordered
eligible rows exactly once. Filtering before slicing and breaking timestamp
ties by ID makes that possible. C requires one consumption per reserved fault
and no payload in evidence. Only post-commit failure leaves a new row among
failed requests.

### Axioms (trusted, not verified here)

Trust Bun's event loop between awaits, the foundation listener and the store
dispatch contract. Exercise the latter through HTTP immediately after writes.
Assume no concurrent changes during the static pagination check.

### Methods per obligation

Run `bun test tests/reply-simulation.test.ts` for A through C. For A vary
owner, number, author, missing target, root 5001 and child 5002. Check a
wrong-owner lookup fails, two successful writes get distinct IDs and an
unmapped credential cannot write. For B generate ordered reference sets of 0,
1, 99, 100 and 101 rows with ties and rows before, at and after the cut-off.
Compare exact ID sequences including the empty final page. For C race two
matching requests against one refusal, exercise an unrelated request, repeat on
an isolated server and compare counts before and after each fault. Inject
distinct header, query and body sentinels and require a non-empty allowlisted
observation without any sentinel. Fail if any case is missing.

### Formal verification decision

Finite transition cases, generated page comparisons and real dispatch races
exercise the adapter contract. They do not prove arbitrary scheduling or
snapshot isolation. No new proof tool is needed.

### Suggested BDD features

Exercise these acceptance scenarios in `features/reply-simulation.feature` with
the existing feature harness or matching Bun HTTP tests for EP-M1.

```gherkin
Feature: Read back replies
  Scenario: Reply inside the original thread
    Given comment 5002 belongs to root 5001
    When a seeded user replies to root 5001
    Then the list and single read show that user and root 5001
  Scenario: Lose the acknowledgement
    Given the next write fails after storage
    When a seeded user posts a comment
    Then the client receives an error and the list contains one new row
  Scenario: Refuse before storage
    Given one refusal is reserved
    When two matching writes arrive
    Then exactly one succeeds and one row is added
```

## Plan of work

### EP-M1 Deliver a reusable comment simulation

Validate optional comment collections beside the seed. Check references and
safe positive IDs. Use an isolated per-simulation store with scoped selectors.
Use a shared action for authorized creation, with deterministic collision-free
allocation and UTC timestamps. Preserve body text. Extend actor selection only
for explicitly configured synthetic Bearer mappings when no simulation header
was supplied. Map before actor middleware caches the context. Reuse the seeded
user checks for reads of identity and all writes. Keep the no-option case
unchanged.

Register these six operations under `/repos/{owner}/{repo}` in focused REST
modules. Return 200 on reads, 201 on creation and GitHub-shaped errors on
invalid inputs, unauthorized writes and missing targets.

```plaintext
GET  /issues/comments/{id}
GET  /issues/{number}/comments
POST /issues/{number}/comments
GET  /pulls/comments/{id}
GET  /pulls/{number}/comments
POST /pulls/{number}/comments/{root}/replies
```

Support pull request conversation comments and inline replies. Return `id`,
`body`, `user` with ID, login and type, `created_at`, `updated_at`, `html_url`,
`issue_url` or `pull_request_url`, and `in_reply_to_id` for replies. Use GitHub
web fragments `issuecomment-4002` and `discussion_r5002` with matching API
ownership links. Support `since` as strictly later update time, one-based
`page` and `per_page` through 100. Validate boundaries.

Provide opt-in per-instance request evidence with sequence, method, route
template and status, bounded retention and explicit loss indication when
retained history overflows. Validate finite ordered rules by method, path,
count and phase. A pre-write refusal skips the action. An ambiguous 5xx after
commit leaves the result available for reconciliation. Document the options and
a complete seed in `docs/users-guide.md`.

## Milestones and plateaus

EP-M1 is the only milestone. Verify A, B and C, review the package export
surface, compare the diff with the conformance basis and update affected
guides. Leave full control discovery, reset and release work separate.

## Concrete steps

From the root install with `bun install --frozen-lockfile`. Add each missing
behaviour to the focused suite first. Observe a failure for the missing
contract, implement the minimum, rerun and then refactor with tests green. Run
`bun fmt` after documentation edits and inspect unrelated churn.

## Validation and acceptance

Run in sequence from the root. Expect zero exits, passing A through C and no
missing diagrams or type errors.

```sh
bun test tests/reply-simulation.test.ts
bun test tests/comment-completion.test.ts
bun test tests/comment-write.test.ts
bun test tests/comment-boundaries.test.ts
bun test tests/comment-read-isolation.test.ts
make check-fmt
make typecheck
make docs-check
make lint
make test
make spelling
bunx markdownlint-cli2 "**/*.md"
nixie --no-sandbox
make build
bun run audit
```

## Idempotence and recovery

Use fresh listeners on 127.0.0.1 port zero and close in test cleanup. Retry
with a fresh seed and no reused rules. Revert only this change if necessary.
Push each gated commit immediately, using the checkpoint marker in AGENTS.md
until EP-M1 passes. Omit it from the milestone commit.

## Artefacts and notes

On 2026-12-22 the build and 610 Core tests passed at `c0d4f8a`. With that
dependency installed in the Rentaneko worktree based on `cab1ea3`,
`make test-live` passed the forced-kill case, 12 guide tests, the doctest, two
Octocrab checks and 14 simulator tests. The vk example exited zero.

The
[Core verification run](https://github.com/leynos/simulacat-core/actions/runs/50706051722)
passed at `c81a7b8`. Local `make all` passed 602 tests and `make build`
succeeded. The
[Rentaneko run](https://github.com/leynos/rentaneko/actions/runs/50710764053)
passed at `311c655`. The live ambiguous-write test retained POST 503, GET 200,
GET 200 in that order across shutdown. The first GET found the stored reply and
the second confirmed observation left the listener usable.

## Interfaces and dependencies

Extend `GitHubSimulatorArgs` additively. Keep `InitialState` intact. Export
types from `src/index.ts` for package callers. Use existing Zod validation and
foundation HTTP facilities. Rentaneko consumes the resulting immutable Git
revision through Bun's development export.

### Shared wire contract

Keep the top-level `comments` option beside `initialState` in both Rust runner
config and Core `simulation`. This avoids changing mapped fixture types in
parallel PR 137. Core validates the following optional fields. Omitted arrays
are empty. The clock defaults to system time. Use one clock for HTTP Date and
stored timestamps. Only review replies set `inReplyToId`.

```json
{
  "issueComments": [],
  "reviewComments": [
    {"owner":"acme","repo":"widgets","number":123,"id":5001,
     "author":{"id":7,"login":"mona","type":"User"},"body":"Review",
     "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"}
  ],
  "bearerUsers":[{"token":"synthetic-only","login":"writer"}],
  "faults":[{"method":"POST","path":"/repos/acme/widgets/issues/123/comments",
             "times":1,"status":503,"phase":"after"}],
  "now":"2026-01-02T00:00:00Z"
}
```

Seed writer and the referenced repository and pull request in `initialState`.
Phase `before` refuses without storage and `after` fails after storage. Pass a
top-level Core `onRequest` callback alongside `comments`. Forward the four
fields as an NDJSON event. Rust retains a bounded history and reports loss.
Synchronize observation consumption before asserting counts.

```json
{"version":1,"event":"request","sequence":1,"method":"GET","route":"/user","status":200}
```

For EP-M1 check that a next Link with `rel="next"` exists exactly when more
rows remain. Compare 100 and 101 rows at page size 100 and place the replay
match on page two for vk. Assert the recovered ID equals the unique stored
reply ID after exactly one POST, with no lost log entries. Check a fixed server
Date against the write clock and exercise the client's since filter.

## Revision note

Initial draft on 2026-12-20 separated reusable REST behaviour from the parallel
launcher and fixture work. Review completed with a conditional pass and the
conditions are reflected in the implementation.

Review update on 2026-12-20 specifies the separate comment option, clock,
request events and second-page replay to protect parallel fixture work and make
the cross-repository validation reproducible.

The comparison base advanced to `ea2ea4b` to include the audit fix from PR 160.
Run the audit gate against that baseline.

PR 160 merged as `167a0bd` with the same base tree. The second CLI review
identified missing API prefixes in fault matching and missing configured origin
fallback. Both regression tests failed first (201 instead of 503 and 500
instead of 200), then passed after preserving the original pathname and
supplying the configured fallback.

On 2026-12-22, record the 2026-12-21 validation at `5c67ad5` and reopen the
plan for actor telemetry, HTTP 401 diagnostics and shared body validation.

The 2026-12-22 follow-up at `c0d4f8a` completes the implementation and local
verification of these changes. The remote review and merge sequence is tracked
on the two pull requests.

The subsequent refactor separates HTTP concerns from storage and isolates GET
handling from POST preparation without changing the public API.

The assessment of `b90fd5e` identified a remaining risk in the default Express
exception response. Check both the response and logs for a private sentinel
alongside the failure count.
