# Publish actor-aware fixture builders (1.3.2)

This ExecPlan (execution plan) is a living document. The sections `Constraints`,
`Tolerances`, `Risks`, `Progress`, `Surprises & discoveries`, `Decision log`,
`Outcomes & retrospective`, `Conformance basis`, and `Verification plan` must
be kept up to date as work proceeds.

Status: COMPLETE (revision 4, based on the issue 156 launcher)

Approval: the user authorized implementation on 2026-12-19. The four
recommendations below stand. On 2026-12-20 the user authorized revision 3 to
use LemmaScript 0.6.23 and repeat the proof feasibility checks. On the same
date the user authorized a separate budget exception and increased ceiling for
the remaining work. Revision 4 records the chosen limits below.

Roadmap item: `1.3.2` (legacy task label `1.3.3`). See `docs/roadmap.md` §1.3.2
(line 114 at the reconciled revision). Requires roadmap item 1.3.1, which is
complete.

Reading rule: every section except `Superseded history` is operative. Where an
earlier revision said something different, the earlier text has been removed
from the operative sections and summarized in `Superseded history`, with a
pointer to its replacement. Nothing in `Superseded history` is a requirement.

## Purpose / big picture

Simulacat Core simulates the GitHub REST and GraphQL APIs from seeded state.
Today a test author seeds that state by handwriting an `initialState` object
literal and passing it to `simulation({initialState})`. Nothing checks that the
pieces agree with each other. An issue can name an author who was never seeded.
A pull request can name a head SHA that has no commit row
(`tests/rest-request-urls.test.ts` lines 66-74 does exactly this). A branch row
and its ref row can carry different SHAs. Many schema defaults are drawn from
Faker (a random fake-data library) or the wall clock, so two runs of the same
test produce different SHAs, timestamps, emails, and identifiers, even for
state the test never mentions, such as the GitHub App installation that the
schema invents for every organization.

The package already exports six thin builders (`buildRepositoryFixture` and
friends in `src/store/builders.ts`). Each validates one entity against its
schema. They do not compose into a coherent seeded state and know nothing about
actors. Before EP-M1, feeding `buildRefFixture` output back into `initialState`
changed its store key. EP-M1 fixed this defect (see `Surprises & discoveries`).

After this change, a test author can write:

```typescript
import {actorHeaders, buildFixtureScenario, simulation} from 'simulacat-core';

const {initialState, handles} = buildFixtureScenario((scenario) => {
  const alice = scenario.user({login: 'alice'});
  const acme = scenario.organization({login: 'acme', members: [alice]});
  const widgets = scenario.repository({owner: acme, name: 'widgets'});
  const feature = scenario.branch({repository: widgets, name: 'feature/login', author: alice});
  const bug = scenario.issue({repository: widgets, author: alice, title: 'Login fails'});
  const fix = scenario.pullRequest({repository: widgets, author: alice, title: 'Fix login', head: feature});
  return {alice, widgets, bug, fix};
});

const app = simulation({initialState});
// GET /user with actorHeaders(handles.alice) returns login "alice".
// GET /repos/acme/widgets/issues/1 returns user.login "alice".
// GET /repos/acme/widgets/pulls/2 returns head.ref "feature/login".
```

Before the simulator starts, the builder guarantees four things. Every actor
named by a fixture (repository owner, organization member, issue author, pull
request author) is seeded. Issues and pull requests share one number sequence
per repository, as on GitHub. Every branch and tag has a matching ref row and
commit row with the same SHA. Building the same scenario twice yields identical
state before parsing, after the simulator's schema parse, and after conversion
to the indexed store. The handles it returns carry canonical coordinates (login,
`owner/name`, number, branch name) and convert into the request header that
selects that actor through the existing `x-simulacat-actor` header.

Two small rules that the builder depends on are also corrected and proven for
all inputs with a formal prover: how a Git ref name is canonicalized (the
source of the `buildRefFixture` defect), and how the next issue or pull request
number is allocated.

Observable success: the new Gherkin feature
`features/actor-aware-fixtures.feature` starts a real simulator from a built
scenario and shows, over HTTP, that GraphQL `viewer`, REST `/user`, REST issue
and pull request reads, and REST and GraphQL ref reads all agree with the
handles. A new users-guide example installs the packed package into a throwaway
consumer, type-checks it against the published declarations, and runs it. An
existing hand-seeded test is migrated to the builder. `make prove` reports
every proof target verified by Dafny.

## Constraints

Hard invariants. Violating any of them requires escalation, not a workaround.

- `C1` Boundary direction. Modules under `src/fixtures/` may directly import
  only: other `src/fixtures/` modules; `src/store/entities.ts`,
  `src/store/entities/*.ts`, and `src/store/keys.ts` (schemas, types, kernels,
  and key helpers); type-only imports and the exported header constant from
  `src/store/actors.ts`; `zod`; and `node:crypto`. They must not directly import
  `express`, `starfx`, `@simulacrum/foundation-simulator`, `@faker-js/faker`,
  or anything under `src/rest/`, `src/graphql/`, `src/middleware/`, or
  `src/store/actions/`. The rule covers direct imports only:
  `src/store/entities.ts` itself imports Faker and the foundation simulator,
  which is acceptable because the builder never reaches a randomized default
  (`C6`). A fitness test enforces the allow-list.
- `C2` One validation path, checked on the effective state. Built state is
  parsed by the same `githubInitialStoreSchema` and converted by the same
  `convertInitialStateToStoreState` that `simulation()` uses. Referential
  integrity is checked on the converted tables, not on the builder's input
  rows, so the check sees exactly what the simulator will read. Because
  `convertInitialStateToStoreState` silently keeps the last of two users,
  organizations, or installations with one key, the builder performs its own
  duplicate checks before conversion.
- `C3` Input-shaped output. `buildFixtureScenario` returns `initialState`
  typed as `InitialState`, which is `z.input<typeof githubInitialStoreSchema>`.
  The simulator parses it exactly once. The builder never returns `z.output`
  rows or indexed tables.
- `C4` No authorization semantics. Actor-awareness means representation and
  referential integrity only. No permission checks, token validation,
  collaborator lattices, or actor-derived `permissions` fields; those belong to
  roadmap items 4.3.1, 4.3.2, and 9.5.2. Builder inputs do not accept
  `permissions`. Installation request actors are out of scope.
- `C5` No silent actor defaults. The builder never defaults a repository
  owner, organization member, issue author, or pull request author. Commit
  authorship is a Git identity, not a request actor: when a branch's `author`
  is omitted, its commit uses the fixed identity
  `Simulacat Author <simulacat@example.test>`, which is not a seeded user.
- `C6` No hidden nondeterminism. Neither building nor the simulator's parse
  and conversion of the built state may consult Faker, the wall clock, or a
  module-global counter. The builder supplies every field listed in the
  determinism inventory (`Context and orientation`).
- `C7` No URL synthesis. The builder never populates URL fields.
- `C8` No new store actions and no pull request issue twins. This task adds
  no create actions for any entity (roadmap 3.1.1 and 8.1.1) and does not seed
  backing issue rows for pull requests or accept an issue's `pull_request` link
  (roadmap 3.3.1).
- `C9` Existing behaviour preserved, with two deliberate exceptions made in
  `EP-M1` and `EP-M2`: the ref canonicalization policy (`Settled policies` §1)
  and coordinate trimming in the repository, branch, and blob schemas
  (`Settled policies` §2). Both are recorded in `CHANGELOG.md` and in a new
  ADR. The six existing `build*Fixture` exports keep their signatures.
- `C10` Repository conventions. No source file exceeds 400 lines; files that
  already exceed it (`src/store/actors.ts` at 954, `src/store/index.ts` at 427,
  `src/rest/index.ts` at 403) must not grow. Exported functions do not
  destructure parameters in their signatures and carry `@param`, `@returns`,
  `@throws`, and `@example` JSDoc where applicable. The one exception to the
  single-parameter-object convention is
  `buildFixtureScenario(compose, options?)`, whose first argument is a
  callback. Biome, Oxlint, and the TypeDoc zero-warning gate pass with no new
  suppressions or baseline entries. Optional input fields are declared
  `?: T | undefined` because `exactOptionalPropertyTypes` is enabled. Indexed
  reads must type-check under `noUncheckedIndexedAccess` without non-null
  assertions.
- `C11` Zod 4. The repository uses `zod` `^4.6.7`, resolved to `4.6.7` in
  `bun.lock`. New code uses Zod 4 APIs as established in `Settled policies` §6
  and must not reintroduce Zod 3 idioms removed by the migration on `main`
  (`.passthrough()`, `z.ZodIssueCode`, `z.string().email()`, `z.string().url()`,
  `z.string().datetime()`, `.optional().default({})` on objects whose defaults
  must be validated).
- `C12` Verification tooling is pinned and isolated. The root `package.json`
  and root `bun.lock` do not change. LemmaScript `0.6.23` is declared exactly
  in an isolated tool workspace, `tools/prove/package.json`, with its own
  committed `tools/prove/bun.lock`, installed with
  `bun install --frozen-lockfile --ignore-scripts`. Dafny is `4.11.0`. CI
  actions are pinned by full commit SHA. `bunx` is not used for `lsc`, because
  an exact top-level version does not freeze transitive resolution.
- `C13` Proofs are deliverables. The two proof kernels and the lemmas `L1`,
  `L2`, and `L3` are machine-checked on the shipped production functions. They
  are not replaced by property tests, and their reviewed preconditions and
  postconditions are not weakened during proof repair.

## Tolerances (exception triggers)

ExecPlan files are excluded from every count below. Counts compare the branch
with its merge base on `main`
(`git diff --numstat $(git merge-base HEAD origin/main)`) and measure net lines
(additions minus deletions) per category. Generated `*.dfy.gen` files,
`tools/prove/bun.lock`, and the regenerated `typos.toml` are excluded from line
counts but each counts as one file in its category.

Categories are assigned by purpose:

- Code: `src/**`, `tests/**`, `features/**`, `scripts/**`, and
  hand-maintained `proofs/**/*.dfy` (whole file).
- Configuration: `Makefile`, `LemmaScript-files.txt`, `lemmascript.json`,
  `proofs/expected-targets.json`, `tools/prove/package.json`,
  `tools/prove/bun.lock`, lint and compiler configuration, `.gitignore`, and
  `.github/**`.
- Documentation: `docs/**` except `docs/execplans/**`, `AGENTS.md`,
  `README.md`, and `CHANGELOG.md`.

Historical evidence, measured with `git show --numstat` and the same
classification: 1.1.2 (`c47de65`) changed 24 code files for +2,035/-110; 1.2.2
(`79b51f3`) 17 files for +835/-157; 1.3.1 (`b42475f`) 28 files for
+3,012/-1,037; 1.4.1 (`4ce19bd`) 40 files for +2,907/-371. Documentation ran
+122 to +359 lines per task. No earlier plan recorded a budget increase.
Earlier revisions of this plan set 2,400 and then 2,800 code lines; revision 2
adds adapters, runtime input validation, a second proof kernel's lemmas, the
proof acceptance scripts, and coordinate work, and re-estimates from the
measured spike sizes (117 kernel lines and 298 proof lines).

The following ceilings apply cumulatively across all three delivery layers
(`EP-M1`, `EP-M2` to `EP-M4`, and `EP-M5` to `EP-M6`).

- Code: at most 5,600 net lines and 68 files under the revision 4 exception.
- Configuration: at most 160 net lines and 10 files.
- Documentation: at most 650 net lines and 13 files.

Other triggers:

- Any category budget exceeded: stop and escalate. Spare capacity in one
  category does not offset another.
- A proof obligation cannot be closed after three focused attempts, or
  closing it would need an `assume`, `{:axiom}`, a bodyless lemma, a weakened
  postcondition, a narrowed precondition, or removal of a target: stop and
  report the unsupported construct, the failing obligation, any counterexample,
  and the approaches tried. Consider a different production representation of
  the kernel before proposing deferral.
- Any change needed to `src/store/actors.ts` beyond importing its exports,
  or any net growth of `src/store/index.ts` or `src/rest/index.ts`: escalate.
- Any change to the signature of an existing public export, or any behaviour
  change beyond the two exceptions in `C9`: escalate.
- Any change to the root `package.json` or root `bun.lock`: escalate.
- A newer non-prerelease LemmaScript release is adopted only by a deliberate
  plan revision that repeats the `EP-M0` checks; do not float the pin.
- `make test` wall time grows by more than 30 seconds over the `EP-M0`
  baseline: stop and tune property run counts before continuing.
- A gate fails three times for the same root cause after fixes: escalate.

### Documentation budget exception

On 20 December 2026 the delivery review identified a required standalone
migration guide. Under the user's budget authorization, increase the
documentation ceiling by one file, from 12 to 13. Keep the 650 net line
ceiling. Use the existing ADR, place all three index links in the existing
contents file and link to the installed example instead of copying its program.
The new guide covers only the step from 0.6.4 to the planned 0.6.5 release. The
unreleased changelog already schedules the seed changes under 0.6.5. Keep the
guide with that entry so consumers see migration advice at the first affected
upgrade. A later 0.7.0 guide would miss that step. Inherited README changes and
the removal of the withdrawn braces exception still count.

### Code budget exception (revision 4)

On 2026-12-20 the user authorized a higher ceiling after the `EP-M3`
escalation. The previous allowance of 4,900 net lines and 60 files left only 10
lines and two files at `fdae8ed`. The required HTTP feature, step definitions
and extracted example handlers alone need three new files. The working draft
briefly reached 4,915 lines while documenting the public API. The committed
milestone stayed below the old ceiling.

The revised ceiling adds 700 lines and eight files. At `fdae8ed` that leaves
710 lines and ten files. Reserve up to 450 lines and six files for the HTTP and
packed-package examples, handler extraction and URL-test migration. Keep the
remaining 260 lines and four files for verification and review repairs. These
are planning estimates within a single hard code ceiling. The documentation
file allowance above also applies. All other ceilings, proof obligations,
property run counts and gates stand.

| Area at `fdae8ed`                     | Net lines | Files |
| ------------------------------------- | --------: | ----: |
| Production source                     | 2,011     | 24    |
| Tests and support                     | 2,106     | 27    |
| Scripts                               | 421       | 3     |
| Proofs including generated companions | 352       | 4     |
| Total                                 | 4,890     | 58    |

The comparison starts at `8966d6d`, the merge base with `origin/main`. It
includes 158 lines in six test files inherited from the launcher branch. The
same code categories measured against `c2a24a2` alone give 4,732 lines in 52
files. Use the main-based total for enforcement. Before each commit, stage the
candidate, run `git diff --cached --numstat` against the merge base and apply
the exclusions above. Recount after any change of base.

Steps taken to control size during `EP-M3`:

- Shared account, repository, ref and numbered coordinates across handle
  types. Derived the frozen handle factory from the same field map. This
  removed repeated field declarations while retaining public TypeDoc coverage.
- Consolidated scenario setup and grouped invalid calls around one seeded
  repository. The named regression suite fell from 347 to 199 lines.
- Replaced eight separate generated command helpers with a dispatch table
  and shared selectors. Factored the corruption catalogue into named mutations
  with expected diagnostics. The two test files shrank by 105 net lines in that
  pass. Both independent oracles and the 200-run checks remain.
- Reused the verified allocator and shared integer schema for both issue and
  pull request planning. Kept all four proof mutations and the two 500-run
  number properties. No proof target or validation gate was removed.

### Proof attempt exception

On 2026-12-20 the user authorized continued focused proof work after the
escalation. The three-attempt stop is lifted for the open allocator and ref
witness obligations on LemmaScript 0.6.23. Record each approach and outcome.
All other tolerances apply. Preserve every target, precondition and
postcondition, and run all four negative controls.

## Risks

- `R1` Ref policy compatibility. Inputs whose `ref` is fully qualified move
  from key `owner/repo:refs/heads/main` to `owner/repo:main`; a small set of
  malformed or ambiguous refs that parsed before are now rejected
  (`Settled policies` §1). Mitigation: named regressions for each class, a
  `CHANGELOG.md` "Changed" entry with migration text, and an ADR.
- `R2` Coordinate trimming compatibility. Repository, branch, and blob
  coordinates with surrounding whitespace are now trimmed, and whitespace-only
  values are rejected. Two rows that differed only by padding now fail loudly
  as duplicates. Mitigation: named regressions, changelog entry, and the
  maintainer confirmation listed in `Decisions requiring maintainer input`.
- `R3` LemmaScript maturity. The project describes itself as a "Tech
  Preview", although `0.6.23` is an ordinary SemVer release. Planning-time
  spikes found two tool behaviours that shape the kernels (a union variant
  tagged `none` is lowered incorrectly; an indexed `while` loop needs a
  non-null assertion under `noUncheckedIndexedAccess`). Mitigation: the kernels
  use the forms that verified in the spike, the pin is exact, and proofs are
  regenerated only through `lsc regen`.
- `R4` Silent non-verification. Plain `lsc check` in batch mode downgrades
  any manifest entry with a timeout above 60 seconds to generation and
  additions checking, and exits 0. Mitigation: `make prove` uses `--slow`, runs
  a false-postcondition canary with a 120-second allowance through the same
  command, and reconciles the run log against the expected target list.
- `R5` Tool supply chain. The isolated LemmaScript tree resolves 129
  packages, including `claimcheck` and three cloud SDKs, and `bun audit`
  reports two moderate `minimatch` advisories in it. Mitigation: the tree is
  never installed by the root `bun install`, lifecycle scripts are disabled, the
  `prove` job has read-only permissions and no secrets. Whether to gate the
  tool tree with the audit ledger is a maintainer decision.
- `R6` Step-phrase collisions. Cucumber step definitions are global
  (`test-plugins.ts`). Mitigation: reuse existing phrases verbatim where they
  mean the same thing, otherwise prefix new phrases with "fixture", and run the
  whole suite at the `EP-M4` red step.
- `R7` The docs-example harness is at its size limit
  (`tests/support/documented-example-execution.ts` is 392 lines). Mitigation:
  the first commit of `EP-M4` moves its handler table into its own module as an
  atomic refactor.
- `R8` Property-test cost. Each model run builds, parses, converts, and
  checks a state several times. Mitigation: at most 25 commands per run,
  index-based references so shrinking works, and the wall-time tolerance.
- `R9` Creation-order dependence. Timestamps and numeric identifiers depend
  on the order of successful operations. Mitigation: SHAs depend only on
  coordinates, the dependence is documented, and snapshot tests use fixed
  scenarios.
- `R10` Version skew between hosts. The development host has Bun 1.4.4 and
  Node 22.23.4; CI pins Bun 1.3.11 and Node 24.11.1. `lsc` requires Node
  `20 || >=22`. Mitigation: the `prove` job's result in CI is the acceptance
  evidence; local runs are advisory.

## Progress

- [x] (2026-11-15) Renamed the branch; Wyvern reconnaissance; prior-art
  research; first draft; community-of-experts review; revision 1.
- [x] (2026-12-06) Rebased onto `main` at
  `18f195bbbe2601cfe38d7b3e1b0a5f94b3449e62`. The spelling-policy refresh that
  revision 1 was stacked on is already on `main`.
- [x] (2026-12-06) Reviewed every intervening change (see
      `Context and orientation`), probed Zod 4.6.7 behaviour on the rebased
      tree, and
      confirmed that the ref defect is still present.
- [x] (2026-12-06) Selected LemmaScript 0.6.18 and Dafny 4.11.0, read the
  release's specifications, and ran feasibility spikes for both kernels, all
  lemmas, the acceptance path, the canary, and four mutation controls.
- [x] (2026-12-06) Wrote revision 2.
- [x] (2026-12-19) User approved revision 2 for implementation.
- [x] (2026-12-19) Replayed all four plan commits onto the issue 156
  launcher branch at `601b41c`. All patches matched without conflicts.
- [x] (2026-12-20) Replayed five unchanged plan commits onto the revised
  issue 156 parent at `c2a24a2`. Confirmed the version pins and repeated
  `EP-M0` on the clean result.
- [x] (2026-12-20) Completed the revision 3 feasibility checks under
  the approved proof attempt exception. Both kernels, all named lemmas, the
  canary, and all four mutation controls behaved as required.
- [x] (2026-12-20) Reproduced eight schema and unit failures and the REST
  404 before connecting the adapters. Routed schema, REST, and GraphQL lookups
  through the verified kernel. Moved the conversion tests from the 711-line
  entity suite to `tests/entity-conversion.test.ts` with shared helpers in
  `tests/support/entity-store.ts`.
- [x] (2026-12-20) Local `make prove` verified the ref kernel and rejected
  the false canary. The audit wiring regression caught a direct CI audit
  invocation. Run advisory reporting through the isolated workspace's
  `report:audit` script and retain the root audit gate.
- [x] (2026-12-20) First full local milestone run after the audit repair
  passed all 511 tests in 128.17 seconds and verified 17 ref checks. Local
  review identified two proof checker edge cases. Check inline Dafny bodies and
  quoted comment delimiters with direct regressions.
- [x] (2026-12-20) Published the ref implementation at `08b94ae` after
  521 tests, 17 verified checks, and zero Dafny audit findings. Hosted `verify`
  passed. Hosted `prove` failed before verification because Bun 1.3.11 rejected
  the isolated version 2 lockfile. Regenerated it with Bun 1.3.11, restored
  Node after Dafny setup, and reproduced the complete proof command with Node
  24.11.1 and Bun 1.3.11. Consolidated duplicate JSON parsing in the result
  checker (local CodeScene score 10.00).
- [x] `EP-M1` Proof toolchain, ref canonicalization, and its proof.
  All four hosted checks passed on `0b80466` in PR 137. CodeRabbit accepted the
  ref proofs within their trust boundary in
  [assessment sc132-proof-0b80466-01](https://github.com/leynos/simulacat-core/pull/137#issuecomment-7877810905).
- [x] Integrated the allocator. Extracted explicit allocation into a separately
  verified helper to meet the complexity limit. The slow batch verified 17 ref
  and eight numbering obligations, including the append lemma. In isolated
  copies of these production sources, regeneration rejected all four mutations
  with failed postconditions. Changing the increment to two broke the bound and
  successor guarantees, starting at one broke empty allocation, and deleting
  either name check broke its respective error guarantee.
- [x] `make prove` accepted both production files, all expected targets and
  zero audit findings on each companion. For the 120-second false contract,
  ordinary check printed `gen-check only` and exited zero. Adding `--slow`
  produced one failed postcondition at `canary.dfy(10,21)` and exited one.
  Replacing the guard's integer schema with a number schema in a scratch copy
  failed both 500-run properties, shrinking to a stored pull request number of
  1.5 and a single explicit request for 1.5.
- [x] `EP-M2` Coordinate agreement, number allocation and its proof, and the
  pure policy core. The first run passed 550 tests in 94.85 seconds. A late
  check for an unseeded pull request endpoint required fresh validation.
- [x] Published `d4134fc` in
      [PR 163](https://github.com/leynos/simulacat-core/pull/163).
  The final 554 tests passed in 91.96 seconds, including the review regressions
  for inherited properties, shared login namespaces and padded coordinates.
  Hosted proof, verification and CodeScene checks passed. CodeRabbit accepted
  L2 and L3 within the stated assumptions.[^number-review]
- [x] `EP-M3` Scenario builder and actor headers. Observed the missing public
  export before implementation. Connected both collaboration planners to the
  guarded allocator and verified the clock and Faker tripwires on generated
  builds. The declaration build exposed an inaccessible symbol. Named the brand
  interface and documented the emitted fields. All 579 tests then passed.
  Review prompted an integer guard at the public allocator boundary, cause
  preservation on callback failure and handling of late rejections. The final
  local run for `93dba8b` passed 582 tests in 72.59 seconds. Hosted CodeScene
  identified complexity in blob lookup, callback lifetime and the fork
  regression. Extracted callback invocation and result checks, and simplified
  the two coordinate lookups.
- [x] (2026-12-20) Recorded the code budget exception and remeasured the
  published `EP-M3` tree at `fdae8ed`. All 582 tests, both proof kernels and
  all four hosted checks passed. The working tree was clean.
- [x] `EP-M4` Behavioural, end-to-end, and migration acceptance. Extracted
  handlers in `6aa4b45` after 582 tests and both proofs passed. The missing
  example failed the inventory check before Cucumber could load. With that
  registration restored, removing the new steps failed all 37 steps of the new
  feature alone. Restoring them passed 93 focused tests including the migrated
  URL checks. Reused the shared write steps and existing example contracts to
  limit growth. At `db909aa` all 619 tests and the full local gates passed.
  CodeRabbit CLI found no issues. The code total reached 5,092 net lines across
  63 files.
- [x] `EP-M5` Verification closure. All four production mutations failed.
  Five generated suites relied on fast-check defaults. Set the shared seed
  explicitly and collected classifications with scratch counters. See the
  production verification record below. At `6b73418` all 619 tests and both
  proof kernels passed. CodeRabbit CLI found no issues. The hosted
  [proof job](https://github.com/leynos/simulacat-core/actions/runs/50618629586)
  passed.
- [x] `EP-M6` Documentation and delivery closure. The API, user, contributor,
  architecture and layout guides document the public scenario and the proof
  boundary. The changelog and ADR record the two migration changes. The roadmap
  links the tested example. Hosted review and landing are tracked separately
  from implementation.

## Surprises & discoveries

Each entry states what was observed, when, and how. All 2026-12-06 probes ran
on the rebased tree with `zod` 4.6.7.

- Before EP-M1, the ref schema was not reparse-stable. In the probe, parsing
  `{qualifiedName: 'main', object: {sha}}` yields `qualifiedName: 'main'` and
  `ref: 'refs/heads/main'`; parsing that output again yields
  `qualifiedName: 'refs/heads/main'`, moving the store key from
  `owner/repo:main` to `owner/repo:refs/heads/main`. First seen 2026-11-15
  under Zod 3; confirmed 2026-12-06 under Zod 4. Every other entity schema, and
  the aggregate schema, was reparse-stable under deep equality when given
  explicit values for randomized fields.
- On 2026-12-06, ref readers disagreed. EP-M1 restored agreement for
  ordinary short names. Short names beginning with `heads/` or `tags/` remain
  ambiguous because bare REST paths treat those prefixes as namespaces. Use
  full refs such as `refs/heads/main` for `main` or `refs/heads/heads/main` for
  a branch literally named `heads/main`. Before EP-M1, `src/rest/utils.ts` line
  5 (`normalizeGitRefPath`) stripped a leading `heads/` or `tags/`;
  `src/graphql/converters/repository.ts` line 38 (`normalizeRefLookup`)
  stripped a leading `refs/heads/` or `refs/tags/`; the schema stripped
  nothing. The REST helper had two callers: `src/rest/index.ts` line 293 and
  `src/extend-api.ts` line 97. Existing tests rely on bare REST paths such as
  `git/ref/main` (`tests/repositories.test.ts` lines 231 and 251,
  `tests/rest-request-urls.test.ts` lines 133 and 166).
- Coordinate handling was inconsistent across schemas on 2026-12-06. The ref,
  commit, issue, pull request, user, organization, and installation schemas
  trimmed their coordinates; the repository, branch, and blob schemas did not.
  Probe: a repository `{owner: ' acme ', name: ' w'}` keeps `full_name`
  `' acme / w'`, while an issue with the same coordinates is stored under
  `acme`.
- Case handling differs between readers. GraphQL `repository(owner, name)`
  compares case-insensitively (`src/graphql/resolvers.ts` lines 160-161); REST
  repository lookup and request-actor resolution (`src/store/actors.ts`,
  `resolveUserActor`) compare exactly.
- `githubInitialStoreSchema` invents an installation for every organization
  that lacks one (`src/store/entities.ts`), and the installation schema then
  draws `created_at` from Faker and, when `updated_at` is absent, calls
  `new Date()` and `faker.date.between`. Probe: an installation with a fixed
  `created_at` and no `updated_at` received `2024-09-19T00:51:44.438Z`.
  Supplying a row is therefore not enough; both timestamps must be supplied.
- `src/store/entities/blob.ts` passes `faker.lorem.paragraphs` as a function
  default. The reference is captured when the module loads, so a later spy on
  `faker.lorem.paragraphs` cannot observe calls to it.
- Repository ids come from a module-global counter
  (`src/store/entities/repository.ts`), which advances whenever a repository
  without an `id` is parsed anywhere in the process.
- `convertInitialStateToStoreState` rejects duplicate keys for repositories,
  branches, refs, commits, issues, pull requests, and blobs, but silently keeps
  the last duplicate user, organization, or installation. Probe: two users named
  `alice` produced one table row.
- The draft login pattern `^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}$` does not
  bound length at 39. Probe: `'a' + '-a'.repeat(38)` has 77 characters and
  matches.
- Zod 4 facts established by probe: `.default(v)` returns `v` without
  validating or transforming it, while `.prefault(v)` feeds `v` through the
  schema; a default inside an optional property still applies
  (`z.string().default('d').optional()` yields `'d'` for a missing key);
  `ctx.addIssue({code: 'custom', message, path})` followed by `return z.NEVER`
  in a transform yields a `z.ZodError` whose issue carries the path;
  `z.strictObject` rejects unknown keys only at the level where it is used, so
  nesting needs it at each level; spreading `.shape` into a new object drops
  object-level refinements; the entity schemas are `ZodPipe` values with no
  `.shape`.
- Seeding backing issue rows for pull requests would surface pull requests
  as GraphQL `Issue` nodes, because `repository.issue` and `repository.issues`
  do not filter them. Observed 2026-11-15; unchanged.
- LemmaScript 0.6.18 spike results (scratch workspace, Dafny 4.11.0):
  - Both kernels and every lemma verify: 13 targets for the ref kernel and 6
    for the allocator, 0 errors, under `string-semantics: javascript-utf16`
    with `dafny-library: local`.
  - The allocator verified without proof additions in its indexed form; that
    form fails `tsc` under `noUncheckedIndexedAccess`. A `for…of` form
    type-checks, and verifies after two loop invariants are added in the
    `.dfy` file.
  - A union variant tagged `none` produced invalid Dafny
    (`member 'None' does not exist in datatype`). Tagging it `missing`
    works.
  - A `//@ type i nat` annotation inside a loop body is not read; it belongs
    at the start of the function body.
  - The ref kernel's three string postconditions needed handwritten prefix
    lemmas; none needed an assumption.
  - A manifest entry `canary.ts 120` with a false postcondition: plain
    `lsc check --backend=dafny` printed "gen-check only" and exited 0;
    `lsc check --backend=dafny --slow` reached Dafny, reported "a
    postcondition could not be proved", and exited 1.
  - Four seeded mutations, applied through `lsc regen` in a scratch copy,
    each failed the intended obligation (see `Verification plan`).
  - `lsc check` on a mutated source without `regen` stops earlier, at the
    additions-only check, so mutation controls must use `regen`.
- `podbot-design.md`, named in the original brief, does not exist in this
  repository.

## Decision log

- `D19` (2026-12-20) Apply the user-authorized code budget exception to the
  complete stack. Retain the comparison with the merge base on `main` so
  inherited changes stay visible. The new ceiling covers the remaining
  acceptance work and review repairs. Escalate again if it is exceeded.

Current decisions only. Each is dated and remains in force unless a later entry
here replaces it. Replaced decisions are in `Superseded history`.

- `D1` (2026-11-15) "Actor-aware" means: every attributable fixture takes an
  explicit actor handle; the builder shows that every referenced actor is
  seeded; and a user handle converts into the request header that selects that
  actor. It does not mean authorization.
- `D2` (2026-11-15) Keep the callback builder,
  `buildFixtureScenario((scenario) => handles, options?)`. Alternatives
  considered and rejected: a persistent immutable builder (awkward handle
  capture); free functions composed afterwards (numbers unknown until
  composition); a declarative data specification (untyped references, implicit
  order; kept possible as a later layer because handles are plain coordinate
  data); seeding through store actions after start (`C8`).
- `D3` (2026-12-06) Planners are pure functions of explicit state. A planner
  takes the current `ScenarioState` (input-shaped tables plus policy state) and
  one validated input, and returns either a new `ScenarioState` and a handle,
  or a list of violations. It mutates nothing. The composer is the single
  transaction owner: it replaces its state reference only on success. A
  rejected call therefore leaves no rows, consumes no number or identifier, and
  does not advance the clock.
- `D4` (2026-12-06) The shared domain path between fixtures and future
  mutations is the pair of proven kernels and the written policies, not the
  planner functions. `normalizeRefName` and `allocateNumber` live under
  `src/store/entities/` so that the create reducers of roadmap 3.1.1 and 8.1.1,
  which will live under `src/store/actions/` and operate on the indexed store,
  can import them without depending on `src/fixtures/`. Planners operate on
  input-shaped arrays and stay fixture-specific.
- `D5` (2026-12-06) Ref canonicalization follows `Settled policies` §1:
  grammar-based parsing, one stored name per ref, rejection rather than
  collapse of ambiguous nested namespaces, and one kernel used by the schema,
  the REST path lookup, and the GraphQL lookup.
- `D6` (2026-12-06) Coordinates follow `Settled policies` §2. The builder
  accepts only canonical coordinates and rejects anything else; it never trims
  or case-folds a coordinate. The repository, branch, and blob schemas gain the
  same trimming the other schemas already apply.
- `D7` (2026-12-06) Handles are frozen, type-branded coordinate records.
  Runtime resolution is by kind and coordinates against the current scenario's
  tables; object identity and the brand are never consulted at runtime. A
  handle from another scenario, or a plain object of the right shape, is
  accepted if and only if an entity of that kind with those coordinates is
  seeded in this scenario. Handles carry no mutable facts such as tip SHAs.
- `D8` (2026-12-06) Issues and pull requests share one per-repository number
  sequence, bounded by the positive GraphQL `Int` range `[1, 2147483647]`. An
  omitted number is 1 for an empty repository and otherwise one more than the
  largest used number. An explicit number is used unchanged when it is an
  unused integer in range. Requests outside the range, already used, or made
  when 2147483647 is used and no explicit number is given, fail.
- `D9` (2026-11-15, amended 2026-12-06) Git rows are seeded coherently. A
  repository seeds its default branch with a root commit. A branch seeds a
  branch row with `protected: false` unless the caller sets it, a
  `refs/heads/<name>` ref row, and one commit row, all sharing a SHA; its
  commit's parent is the tip of its `from` branch, which defaults to the
  repository's default branch and must be in the same repository. A fork
  (`repository({forkOf})`) sets `fork: true` and copies the parent's
  default-branch commit rows so the histories share ancestors. A tag seeds a
  lightweight tag: a ref row whose `ref` is `refs/tags/<name>` and whose
  `object` is `{type: 'commit', sha}` for the target branch's tip. No annotated
  tag object is implied.
- `D10` (2026-12-06) Deterministic values come from explicit policy state. A
  SHA is the SHA-1 of a string built from the entity's coordinates. The logical
  clock yields `epoch + tick seconds`, where `epoch` defaults to
  `2024-01-01T00:00:00.000Z` and the tick advances once per successful composer
  operation; every row created by one operation shares its timestamp. Users and
  organizations share one account id sequence; repositories, issues, pull
  requests, and installations have their own.
- `D11` (2026-12-06) The attributes contract follows `Settled policies` §4:
  explicit, strict, per-entity allow-lists validated at runtime, with no
  `attributes` on branches, tags, or blobs.
- `D12` (2026-12-06) Builder misuse throws `FixtureScenarioError`, an
  `Error` subclass with a `code` (`unknown-reference`, `duplicate`,
  `invalid-number`, `invalid-relation`, `invalid-input`, `schema`, or
  `composition`), an `entity` kind, a readonly `violations` list, and a `cause`
  where one exists.
- `D13` (2026-11-15) Public names avoid collisions with existing exports:
  handles are `*Handle`, inputs are `Scenario*Input`, and the callback argument
  is a `FixtureScenarioComposer`.
- `D14` (2026-12-06) `actorHeaders` accepts
  `UserHandle | AnonymousFixtureActor` and returns the header with the login
  spelled exactly as seeded, because request-actor resolution compares exactly.
- `D15` (2026-12-20) Verification tooling: LemmaScript 0.6.23 from an
  isolated, lockfile-frozen workspace; Dafny 4.11.0; string model
  `javascript-utf16` with `dafny-library: local`; proofs under `proofs/` through
  `proof-dir`; acceptance through `make prove` as defined in
  `Verification plan`. `lsc` is a Node program and runs through its own `node`
  shebang; this exception to the Bun default is recorded in `AGENTS.md` in
  `EP-M6`.
- `D16` (2026-12-06) Formal proof covers `L1`, `L2`, and `L3` on the
  production kernels. A reviewer's recommendation to drop the proofs was not
  adopted: the brief requires them, and the spike shows they are tractable.
- `D17` (2026-12-06) Migrate the fixture in
  `tests/rest-request-urls.test.ts` to the builder in `EP-M4` as an ergonomics
  check on a real test.
- `D18` (2026-12-06) Record the ref and coordinate policies in a new ADR,
  `docs/adrs/adr-0004-lemmascript-proof-boundary.md`, following the naming rule
  in `docs/documentation-style-guide.md`.

## Decisions requiring maintainer input

These are the only items on which approval should take an explicit position.
The plan is executable as written if each recommendation is accepted.

1. Coordinate trimming in the repository, branch, and blob schemas (`R2`).
   Recommendation: accept. It is a small public behaviour change that makes
   every schema agree; without it, hand-seeded padded coordinates keep
   producing rows that their relations cannot find.
2. Rejection of ambiguous refs (`Settled policies` §1, failure cases 2
   to 4). Recommendation: accept. The alternative, stripping one namespace,
   stores a name that every reader then misreads as a different ref.
3. Audit policy for the isolated tool tree (`R5`). Recommendation: do not
   gate it with `security/audit-exceptions.json`; report `bun audit` output in
   the `prove` job log.
4. Whether the `prove` job becomes a required status check in branch
   protection. Recommendation: yes, once `EP-M1` has merged. The plan treats a
   green `prove` job as an acceptance requirement either way.

## Settled policies

These policies are fixed before any kernel or theorem is frozen. Schema
parsing, builder inputs, handles, duplicate detection, store keys, REST lookup,
and GraphQL lookup all follow them.

### 1. Ref grammar, canonical form, and failures

A ref input is the trimmed string `raw`, taken from the fixture's `ref` field
when present and otherwise from `qualifiedName` (the existing precedence,
unchanged), together with the target `object.type` (`commit` or `tag`).

Grammar, tried in this order:

1. `refs/heads/<Name>` is a branch ref.
2. `refs/tags/<Name>` is a tag ref.
3. `refs/<Rest>`, where `<Rest>` is anything else, is a ref in another
   namespace, for example `refs/pull/1/head`.
4. Any other string is a short name.

Canonical representation, a pair `(qualifiedName, ref)`:

- Branch or tag ref: `qualifiedName` is `<Name>`; `ref` is `raw`.
- Other namespace: `qualifiedName` and `ref` are both `raw`.
- Short name: `qualifiedName` is `raw`; `ref` is `refs/tags/` + `raw` when
  `object.type` is `tag`, and `refs/heads/` + `raw` otherwise. This legacy
  default is the only place where the target type influences the namespace.
  Callers who need a lightweight tag pass the full `refs/tags/<name>` ref with
  `object.type: 'commit'`, and the builder always does so.

Store key: unchanged, `owner/repo:qualifiedName`.

Failure cases, exactly these and no others:

1. `empty`: `raw` is the empty string.
2. `empty-name`: `raw` is `refs/heads/` or `refs/tags/`.
3. `nested-namespace`: `<Name>` in a branch or tag ref itself starts with
   `refs/`, for example `refs/heads/refs/heads/main`.
4. `reserved`: `<Rest>` is empty, `heads`, or `tags` (the strings `refs/`,
   `refs/heads`, and `refs/tags`).

Why case 3 is rejected rather than stripped once or collapsed. Stripping one
namespace would store `refs/heads/main` as the name of a branch literally called
`refs/heads/main`. The store's key space holds short names and other-namespace
full refs side by side, told apart only by a leading `refs/`, and both
`qualifiedName` inputs and GraphQL lookups accept either a short name or a full
ref. Every later reader would therefore read the stored name as the full ref of
branch `main`. Collapsing recursively would silently merge two distinct refs.
Rejection narrows the accepted domain by a class of names that the current
store cannot represent unambiguously, and preserves identity for everything
accepted.

Retained limitation: a branch and a tag with the same `<Name>` share one store
key, as they do today. The schema reports the second as a duplicate key at
conversion; the builder reports it as `duplicate`. Removing this limitation
needs a store-key change and is out of scope.

Not policed by the schema: Git's fuller `check-ref-format` rules. The builder
applies a stricter grammar to names it creates (§2).

Readers:

- Schema: `githubRefSchema` trims its fields as today, then calls
  `normalizeRefName(ref ?? qualifiedName, object.type)` in its transform and
  reports a failure with `ctx.addIssue({code: 'custom', …})` and `z.NEVER`.
- GraphQL `Repository.ref(qualifiedName:)`: `refLookupName(qualifiedName)`,
  which is `normalizeRefName(qualifiedName, 'commit')` reduced to the stored
  name, or "missing".
- REST `git/ref/{ref}`, both readers: `refLookupNameFromRestPath(path)`. A
  path starting with `heads/` or `tags/` is looked up as `refs/` + path. Any
  other path is looked up as given, which retains today's tolerance of bare
  names such as `git/ref/main`. A failed normalization is a 404.
- Pull request `base.ref` and `head.ref` hold branch short names, as today.
  The pull request schema is not changed; the builder emits short names.

REST treats `pull/1/head` as a short name. To retrieve a ref from that
namespace, supply `refs/pull/1/head` in full. A branch whose own name starts
with `heads/` or `tags/` needs its full path. GraphQL lookups by full ref reach
both.

Laws, each separately stated and separately evidenced (`L1` in the
`Verification plan`): canonical validity, exact failure characterization,
idempotence, identity preservation, and lookup agreement.

Compatibility: inputs with a fully qualified `ref` change store key to the form
that readers already use; inputs in failure cases 2 to 4 are newly rejected;
nothing else changes.

### 2. Coordinates

One policy governs every coordinate before a handle is issued or a duplicate is
checked. The builder validates and rejects; it never trims, case-folds, or
normalizes a coordinate, so the stored spelling is the supplied spelling.

- Login (user or organization): ASCII letters and digits with single
  interior hyphens, matching `^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$`, and,
  independently, a total length from 1 to 39. The length check is separate from
  the pattern. Logins are unique across users and organizations together,
  compared after ASCII lower-casing; the first spelling is preserved and a
  second spelling is a `duplicate`.
- Repository name: 1 to 100 characters from `[A-Za-z0-9._-]`, not `.` or
  `..`. Unique within an owner, compared after ASCII lower-casing, so the
  case-insensitive GraphQL reader and the exact REST reader agree on which
  repository exists.
- Branch and tag names: 1 to 255 ASCII characters; one or more components
  from `[A-Za-z0-9._-]+` joined by single `/`; no component starts with `.` or
  ends with `.lock`; no `..`; no trailing dot. The name does not start with `-`
  or `refs/` and is not `HEAD`. Compared exactly, because Git ref names are
  case-sensitive. Branch and tag names share one name space per repository (§1).
- Blob path: non-empty; no leading `/`; no leading or trailing character
  that `String.prototype.trim` would remove; no characters in U+0000 to U+001F
  or U+007F. Other Unicode is allowed and is compared by UTF-16 code unit
  without normalization. Unique within a repository.
- Issue and pull request numbers: `D8`.
- Reserved separators: the store-key separators `/`, `:`, `#`, and `!`
  cannot occur in a login or repository name under these grammars, so every
  store key decomposes uniquely.
- Titles are not coordinates. The builder rejects a title that is empty
  after trimming and stores the trimmed title, which is what the schema would
  store.

Schema agreement. `EP-M2` introduces one `coordinateString` fragment
(`z.string().trim().min(1)`) in `src/store/entities/shared.ts` and applies it
to the repository schema's `owner` and `name`, the branch schema's `owner`,
`repo`, and `name`, and the blob schema's `owner` and `repo`, matching the
schemas that already trim. Blob `path` and repository `default_branch` retain
their input spelling. The integrity check trims the latter only when resolving
the branch key, preserving the existing seed schema under `C9`.

Actor lookup. The header value is `user:<login>` with the seeded spelling. A
header with a different case does not resolve and the request is anonymous;
this is the existing behaviour of `resolveUserActor` and is not changed.

### 3. Representations

Four representations are kept distinct in names and types:

- Input-shaped state: `InitialState`, which is
  `z.input<typeof githubInitialStoreSchema>`. The builder's tables and result
  use only this shape. Row types are the existing `*FixtureInput` aliases plus
  new type-only aliases for user, organization, installation, and blob inputs.
- Parsed state: `GitHubStore`, which is
  `z.output<typeof githubInitialStoreSchema>`. Produced only by the schema
  parse.
- Domain entities: `GitHubRepository`, `GitHubRef`, and the other
  `z.output` entity types, which are the rows of the parsed state.
- Indexed store: the keyed tables returned by
  `convertInitialStateToStoreState`.

The builder constructs the first, and derives the second and fourth only to
validate (`C2`) before discarding them.

### 4. Attributes and ownership of input

Each composer input is validated at runtime by a `z.strictObject` schema in
`src/fixtures/inputs.ts`, strict at every nesting level, written out explicitly
rather than derived from the entity schemas (which are pipes without `.shape`,
and whose object-level rules would not survive a spread). The TypeScript
`Scenario*Input` types are inferred from these schemas with `z.input`, so the
static and runtime contracts are one definition. Unknown keys at any depth,
whether written inline, spread from a variable, or supplied by a JavaScript
caller, fail with `invalid-input`.

Per entity kind (fields outside these lists are builder-owned and cannot be
set):

- User. Fields: `login`, `name`, `email`. `attributes`: `bio`.
- Organization. Fields: `login`, `name`, `members` (user handles).
  `attributes`: `description`.
- Repository. Fields: `owner`, `name`, `defaultBranch`, `visibility`,
  `forkOf`. `attributes`: `description`, `homepage`, `language`, `topics`
  (non-empty when given, because the schema replaces an empty list with default
  topics), `license`, `is_template`, `has_issues`, `has_projects`, `has_wiki`,
  `has_pages`, `has_downloads`, `has_discussions`, `archived`, `disabled`,
  `forks_count`, `stargazers_count`, `watchers_count`, `size`,
  `open_issues_count`, and `security_and_analysis` (each of its four features a
  strict `{status}` object). The twin counters `forks`, `stargazers`,
  `watchers`, and `open_issues` are set by the builder from the `*_count`
  values.
- Branch. Fields: `repository`, `name`, `from`, `author`, `message`,
  `protected`. No `attributes`.
- Tag. Fields: `repository`, `name`, `target` (a branch handle). No
  `attributes`.
- Blob. Fields: `repository`, `path`, `content` (required), `encoding`. No
  `attributes`.
- Issue. Fields: `repository`, `author`, `title`, `number`, `state`,
  `body`. `attributes`: `closed_at`, allowed only when `state` is `closed`.
- Pull request. Fields: `repository`, `author`, `title`, `head`, `base`,
  `number`, `state`, `draft`, `body`. `attributes`: `mergeable`; `closed_at`,
  allowed only when `state` is `closed` or `merged`; and `merged_at`, allowed
  only when `state` is `merged`.

Builder-owned everywhere: identity and coordinates, ids and node ids, actor
references, `created_at`, `updated_at`, `pushed_at`, commit dates, every URL
field, `permissions`, `private` (derived from `visibility`), `fork`,
`default_branch`, `full_name`, `issue_number`, branch `protection`, and an
issue's `pull_request` link. Lifecycle timestamps (`closed_at`, `merged_at`)
are the only timestamps a caller may supply, and must be ISO 8601 date-times.

Ownership. The builder retains nothing the caller passed. Every accepted value
is the output of a Zod parse, which builds new objects and arrays, so later
mutation of an input object, its `attributes`, or a nested array cannot change
a scenario. The returned result object, the returned `initialState` at every
depth, and every handle at every depth are frozen. The caller's own container
of handles (the value returned from the callback) is returned as given and is
not frozen, because the builder does not own it.

### 5. Composition, failure, and reproducibility

- The callback is synchronous. A callback whose return value is a thenable
  fails with `composition`.
- The composer is locked when the callback returns or throws. Any later call
  on a retained composer, including one scheduled from inside the callback,
  fails with `composition` and changes nothing.
- A composer call that fails throws `FixtureScenarioError` and leaves the
  scenario exactly as it was (`D3`). A callback may catch the error and
  continue; the result is the same as if the failed call had never been made.
- An exception that escapes the callback aborts the build; no result is
  returned.
- Reproducibility holds when the callback is deterministic and makes the
  same sequence of calls with equal inputs, with the same `options.epoch`.
  Under those conditions two builds are deeply equal before parsing, after
  parsing, and after conversion, regardless of the wall clock, of Faker's
  state, of other parses in the same process, and of other scenarios built in
  between. Timestamps and numeric identifiers depend on the order of successful
  calls by design; SHAs do not.

### 6. Zod 4 usage

Established against `zod` 4.6.7 by the probes in `Surprises & discoveries`:

- Builder input schemas use `z.strictObject` at every level, `z.int()` with
  `.min(1).max(2147483647)` for numbers, `z.iso.datetime()` for lifecycle
  timestamps, and `z.record(z.string(), z.string())` only for `license`, which
  the repository schema itself models as an open map.
- The builder supplies values instead of relying on schema defaults. Where a
  schema default remains in play it is static (`.default()` returning a
  constant, or `.prefault({})` expanding to constants). The builder passes all
  ten top-level arrays, so the aggregate's `.optional().default([])` fields and
  its installation-synthesizing transform add nothing.
- The ref schema reports invalid refs from its transform with
  `ctx.addIssue({code: 'custom', message, path})` and `z.NEVER`, the pattern
  already used in `src/store/entities/blob.ts`.
- Builder code wraps a `z.ZodError` as the `cause` of a
  `FixtureScenarioError`, renders its message with `z.prettifyError`, and maps
  `error.issues` paths into `violations`.
- No schema is composed by spreading `.shape`.
- Idempotence is required only where reparsing output is part of the
  contract. That is the ref schema, whose output type is assignable to its
  input type and whose output is documented for reuse (`INV-1`). The aggregate
  schema deliberately maps an input domain to a different output domain; its
  law is preservation, not idempotence (`INV-8`).

## Conformance basis

The plan is reconciled with `main` at
`18f195bbbe2601cfe38d7b3e1b0a5f94b3449e62` ("Bump the github-actions group
across 1 directory with 2 updates (#149)"), fetched on 2026-12-06.

Upstream artefacts at that revision:

- `docs/roadmap.md` §1 idea, §1.3 step ("whether mutations and test fixtures
  can share one domain path"), and §1.3.2 task (`RM-1.3.2`). Success criterion
  `RM-1.3.2-S`: "new tests can compose actor-aware repository fixtures through
  published builders." Later dependants, all still open: 1.5.1 (label
  builders), 3.1.1 and 8.1.1 (create flows), 3.3.1 (issue links), 4.3.1 and
  4.3.2 (permissions), 9.2.1 (scenario recipes), 9.3.1 (reset), and 9.5.2
  (permission and token scenarios).
- `docs/architecture.md` §State model and §Extension seams (`ARCH-STATE`,
  `ARCH-SEAMS`); lines 58-60 describe `src/store/builders.ts`.
- `docs/developers-guide.md` §Linting rules (line 250) and §Testing
  expectations (line 399) (`DEV-LINT`, `DEV-TEST`).
- `docs/github-rest-api-audit.md` §Extension Surface (`REST-EXT`).
- `docs/api-reference.md` §Exported fixture schemas (line 61) (`API-FIX`).
- `docs/mocking-services-with-simulacrum-actors-and-stable-keyset-connections.md`
  §5, §6, §9, and §25 (`MOCK-KEYS`, `MOCK-SEED`, `MOCK-ACTIONS`, `MOCK-CLOCK`).
- `docs/adrs/adr-0001-linting-strategy.md` (relocated from
  `docs/adr-001-linting-strategy.md` by #132) governs lint tooling.
- `docs/documentation-style-guide.md` governs ADR naming
  (`adrs/adr-nnnn-title-slug.md`).
- `AGENTS.md` (file-size rule, Bun default, spelling gate).
- `podbot-design.md`: named in the original brief, absent. No requirement is
  drawn from it.

Already satisfied upstream, and therefore not part of this task: the Zod 4
migration (#141); the spelling-policy refresh that revision 1 carried as a
separate base branch; nested-default isolation for repository fixtures
(`tests/entities.test.ts`, added by #141).

Trace links:

```plaintext
RM-1.3.2-S -> MOCK-SEED -> EP-M3 -> tests/fixture-scenario.test.ts
RM-1.3.2-S -> ARCH-SEAMS -> EP-M4 -> features/actor-aware-fixtures.feature
RM-1.3.2-S -> API-FIX -> EP-M4 -> users-guide tested-example actor-aware-fixture-scenario
RM-1.3 step -> MOCK-ACTIONS -> D4 -> src/store/entities/ref-name.ts, src/store/entities/numbering.ts
MOCK-KEYS -> EP-M1 -> L1 -> proofs/src/store/entities/ref-name.dfy
MOCK-KEYS -> EP-M2 -> L2, L3 -> proofs/src/store/entities/numbering.dfy
MOCK-CLOCK -> EP-M2/EP-M3 -> INV-5 -> tests/fixture-determinism.test.ts
DEV-TEST -> EP-M1..EP-M5 -> proofs, properties, named regressions, HTTP scenarios
```

## Verification plan

Evidence is labelled by kind throughout: machine-checked theorem (Dafny,
through LemmaScript), generated testing (fast-check), named regression (example
tests), runtime integration evidence (real HTTP and GraphQL, packed package),
and trusted assumption (axiom). All fast-check properties use
`propertyTestSeed` from `tests/support/property-test-seed.ts` and record
classification statistics.

### Selected toolchain

- LemmaScript `0.6.23`. On 2026-12-20 npm reported this stable version as
  `latest`. The isolated frozen installation reported the same CLI version. The
  npm package identifies upstream commit
  `9ca0e126d1c8ddbfdf7bae574c487de4df13c05f` and integrity
  `sha512-tXSUB+xWO1kZMmPQ5hkryoOF2j2rZ+u/tOgNo0+VYR7E/6ZIp0vr4MdL7CMLMg2deWXNDJDrZcMDq6q5MnRWQg==`.
- Dafny `4.11.0`, the version upstream's reusable workflow pins at that
  commit and the version installed on the development host. .NET `8.0.x`.
- Node 24.11.1 in CI (the existing `NODE_VERSION`); `lsc` requires Node
  `20 || >=22`.
- CI actions for the `prove` job, pinned by commit:
  `dafny-lang/setup-dafny-action@be023fc606339d46ed6b077dcb8614d0279ded31`
  (v1.9.1) and `actions/setup-dotnet@0f4a354dd5547a28c70b7853dbd95d5b67886e73`
  (v6.1.0); checkout, Bun, and Node setup reuse the pins already in
  `.github/workflows/ci.yml`.
- Project options in `lemmascript.json`: `string-semantics: javascript-utf16`,
  `dafny-library: local`, `proof-dir: proofs`. UTF-16 is chosen because the ref
  kernel slices and compares arbitrary JavaScript strings, including ones with
  unpaired surrogates, which the default Unicode-scalar model excludes.

### Proof kernels and trust inventory

Two production files, each self-contained (no imports, no externs, no type
shadows), annotated in place with `//@` contracts:

- `src/store/entities/ref-name.ts`: `normalizeRefName`, `refLookupName`,
  `refLookupNameFromRestPath`. Uses only string equality, `startsWith`, `slice`
  with constant offsets, and concatenation.
- `src/store/entities/numbering.ts`: `allocateNumber`. Uses integer
  comparison, `Array.prototype.includes`, a `for…of` loop, and `+ 1`.

Trusted, not proven: LemmaScript's translation of these constructs (`A4`);
Dafny and Z3; Zod's `trim` and type checks that run before the ref kernel; the
runtime guard that establishes the allocator's numeric precondition, which is
ordinary TypeScript covered by tests (`INV-3`). No callee contract is relied
on: the only cross-function calls are within `ref-name.ts`, including the two
private namespace helpers. Dafny uses their translated bodies.

Maintained proof files live at `proofs/src/store/entities/*.dfy` beside their
generated `*.dfy.gen` companions. They change only through `lsc regen`, which
three-way merges, and additions must not contain `assume`, `{:axiom}`,
`{:verify false}`, or a bodyless lemma or function.

### Lemmas (machine-checked theorems)

`L1` Ref normalization, for every string `raw` and every object type. All five
parts verified in the spike.

- `L1a` Canonical validity (postconditions of `normalizeRefName`): on
  success, `qualifiedName` is non-empty and starts with neither `refs/heads/`
  nor `refs/tags/`; `ref` starts with `refs/`; for a branch or tag ref, the
  namespace prefix followed by `qualifiedName` equals `raw` and `ref` equals
  `raw`; for another namespace, both equal `raw`; for a short name,
  `qualifiedName` equals `raw` and `ref` is the type's prefix followed by `raw`.
- `L1b` Failure characterization: the function is total, and it returns
  `empty`, `empty-name`, `nested-namespace`, or `reserved` in exactly the cases
  listed in `Settled policies` §1 and succeeds otherwise. `EP-M1` states this
  as one postcondition per reason in each direction.
- `L1c` Idempotence (lemma `NormalizeIdempotent`): if
  `normalizeRefName(raw, t1)` succeeds, then normalizing its `ref` with any type
  `t2` returns the same result.
- `L1d` Identity preservation (lemma `NormalizeIdentity`): if two accepted
  inputs yield the same `qualifiedName`, then either their canonical `ref`
  values are equal, or they are the `refs/heads/` and `refs/tags/` twins of
  that one name. Idempotence alone would not establish this.
- `L1e` Lookup agreement (lemma `LookupAgreement`): for an accepted input,
  `refLookupName` of its `ref` and of its `qualifiedName` both return its
  `qualifiedName`; `refLookupNameFromRestPath` of its `ref` without the leading
  `refs/` returns its `qualifiedName` whenever it is a branch or tag ref; and
  `refLookupNameFromRestPath` of its bare `qualifiedName` returns it unless
  that name starts with `heads/` or `tags/` (the retained REST limitation).

`L2` Exact allocation (postconditions of `allocateNumber(used, request)`).
Precondition: every element of `used` is an integer in `[1, 2147483647]`. For
every request: an explicit value in range and not in `used` returns that value
unchanged; an explicit value out of range returns `out-of-range`; an explicit
value in `used` returns `in-use`; an automatic request returns 1 when `used` is
empty, and otherwise a value whose predecessor is in `used` and which exceeds
every element; an automatic request returns `exhausted` exactly when 2147483647
is in `used`; every successful value is in range and not in `used`. No
intermediate value exceeds 2147483647 before the exhaustion check.

`L3` Preservation of distinctness (lemma `AppendPreservesDistinctness` and
verified method `AllocateThenAppend`): if `used` has no duplicates and
satisfies the precondition, then after a successful allocation `used` followed
by the result has no duplicates and still satisfies the precondition; after a
failed allocation `used` is unchanged. The method calls `allocateNumber`
itself, so the lemma is tied to the allocator's actual contract.

Witnesses (lemma `Witnesses`, machine-checked): one concrete member of each
grammar class and each failure reason evaluates as documented, which shows that
the antecedents above are satisfiable. For `L2`, `used = []` and
`used = [1, 3]` satisfy the precondition and are exercised by named regressions.

### Proof acceptance

`make prove` is the single acceptance command. It runs `scripts/prove.mjs`,
which performs, in order, and fails on the first failure:

1. Install the tool workspace:
   `bun install --frozen-lockfile --ignore-scripts` in `tools/prove`.
2. Check versions: `lsc version` prints `0.6.23` and `dafny --version`
   starts with `4.11.0`. A missing or different tool is a failure, never a skip.
3. Run the canary. In a fresh temporary directory, write a function with the
   deliberately false postcondition `\result === n + 2` for a body returning
   `n + 1`, and a manifest line giving it a 120-second allowance. Run the same
   verification command as step 4. Require a non-zero exit and Dafny's text "a
   postcondition could not be proved". A parser error, a missing executable, or
   a zero exit fails the canary. Remove the directory.
4. Verify: `lsc check --backend=dafny --slow` from the repository root,
   batching over `LemmaScript-files.txt`. `--slow` is required because, without
   it, any entry whose manifest timeout exceeds 60 seconds is only generated
   and additions-checked.
5. Check drift and integrity: `git diff --exit-code -- proofs` shows no
   change to any committed `*.dfy.gen` or `*.dfy`; no `*.dfy.base` or
   `*.dfy.merged` file exists; no proof addition contains a forbidden
   construct. Require `dafny audit` to report zero findings for each maintained
   companion. Its exit status alone is insufficient. Place the opening brace on
   a separate line after specifications, or inline on a plain signature.
6. Reconcile results: read the records this invocation appended to
   `.lemmascript/runs.jsonl` and compare them with
   `proofs/expected-targets.json`. Every listed file must have a record with
   `cmd` `check`, `stage` `ok`, `exit` 0, `partial` false, an empty `failed`
   list, `lsc` `0.6.23`, and a `passed` list that includes every expected
   target. Expected targets: for `ref-name.ts`, `normalizeRefName`,
   `normalizeRefName_ensures`, `refLookupNameFromRestPath`, `PrefixFacts`,
   `NormalizeIdempotent`, `NormalizeIdentity`, `LookupAgreement`, and
   `Witnesses`; for `numbering.ts`, `allocateNumber`, `Distinct`,
   `AppendPreservesDistinctness`, and `AllocateThenAppend`. A generated,
   skipped, timed-out, or missing target is a failure.

The `prove` CI job runs `make prove` on every pull request and push to `main`.
It is separate from the `verify` job. A green `prove` job on the final commit
is an acceptance requirement for this task.

Mutation controls, run once in `EP-M5` on a scratch copy through `lsc regen`
and recorded in `Artefacts and notes`, each of which must fail the named
obligation and is then discarded: returning `max + 2` (fails the range and
empty-sequence postconditions of `L2`); starting the running maximum at 1
(fails a loop invariant on entry); removing the empty-name check (fails `L1a`
non-emptiness); removing the nested-namespace check (fails the `L1a` prefix
postcondition). All four behaved this way in the planning spike.

### Invariants

`INV-1` Ref schema law. Kinds: theorem (`L1`), generated testing, named
regression. For every valid ref input, parsing the schema's output again
returns a deeply equal value; stored names follow `Settled policies` §1.

- Artefacts: `tests/ref-name.test.ts`, `tests/entities.test.ts`,
  `tests/entity-conversion.test.ts`, and `tests/ref-lookup-agreement.test.ts`.
- Generated classes, each required above 10% of runs: short names, branch
  refs, tag refs, other namespaces, nested namespaces, reserved forms, and
  names containing astral characters or unpaired surrogates.
- Named regressions: `main`; `refs/heads/main`; `v1.0.0` with type `tag`;
  `refs/tags/v1` with type `commit`; `refs/pull/1/head`;
  `refs/heads/refs/heads/main` (rejected, `nested-namespace`); `refs/heads/`
  (rejected, `empty-name`); `refs/tags` (rejected, `reserved`); `refs/heads/v1`
  beside `refs/tags/v1` (duplicate key); `qualifiedName: 'ignored'` with
  `ref: 'v1.0.0'` (existing precedence).
- Runtime integration: for a seeded branch `feature/x` and tag `v1`, REST
  `git/ref/heads/feature/x`, `git/ref/feature/x`, and `git/ref/tags/v1`,
  through both REST readers, and GraphQL `ref(qualifiedName:)` with the short
  and full names, all return the same ref.
- Non-vacuity: each regression covers a former failure or a distinct kernel
  branch. Before EP-M1, lookup failed for a ref seeded by its full name.

`INV-2` Referential integrity on the effective state. Kinds: generated testing,
named regression, runtime integration. In the converted tables of every built
state: each repository's owner is a seeded user or organization; each
organization named in a user's `organizations` is seeded; each organization has
exactly one installation, whose `account`, `target_id`, and `target_type` match
it; each repository's `default_branch` has a branch row; each branch has
exactly one ref with its name and `refs/heads/` ref and its SHA, and exactly
one commit with that SHA; each tag ref points at a seeded commit; each commit
parent is a seeded commit in the same repository; each blob, issue, and pull
request names a seeded repository; each issue and pull request author is a
seeded user; each pull request's base ref belongs to its repository, its head
ref to the head repository, and both SHAs equal the refs' SHAs.

- Two independent oracles must agree on every generated state: the
  builder's `findStoreIntegrityViolations(tables)` and a test-only oracle in
  `tests/support/fixture-integrity-oracle.ts`, written separately against the
  production key helpers. Neither treats a successful parse and conversion as
  evidence of integrity.
- Model: up to 25 generated composer calls per run, references chosen by
  index into earlier handles, including forks, tags, blobs, caught failures,
  and cross-owner pull requests. 200 runs.
- Negative controls, generative: apply one corruption from a catalogue to a
  valid input-shaped state, parse and convert it, and require both oracles to
  report the expected code. The catalogue includes rows that are each valid
  alone: an unknown owner; an unknown author; a user naming an unseeded
  organization; a missing or mismatched installation; a missing head ref; a
  mismatched head SHA; a base ref in another repository; a dangling commit
  parent; a repository whose owner differs from its issue's owner only by
  padding that parsing removes, which creates a collision or breaks the
  relation; and two logins differing only by case.
- Runtime integration: the `EP-M4` feature reads the same relations over
  HTTP.

`INV-3` Shared, exact numbering. Kinds: theorem (`L2`, `L3`), generated
testing, named regression. The runtime guard `allocateRepositoryNumber`
collects every issue and pull request number of the repository from the tables,
checks each one and any requested number with
`typeof n === 'number' && Number.isInteger(n) && 1 <= n && n <= 2147483647`,
reports a violation as `invalid-number`, and only then calls the kernel.

- Generated testing: mixed explicit and automatic requests against a
  `Set<number>` model, 500 runs, with boundary values `0`, `-1`, `1.5`, `NaN`,
  `Infinity`, `2147483647`, `2147483648`, and `Number.MAX_SAFE_INTEGER`, as
  requests and, through a corrupted table, as used values.
- Non-vacuity: removing the guard's integrality check makes the property
  fail on `1.5`; the mutation controls above cover the kernel.

`INV-4` Branch, ref, commit, and tag coherence: the Git clauses of `INV-2`,
with named regressions for the default branch, a non-default `from`, a fork,
and a lightweight tag whose `object.type` is `commit`.

`INV-5` Determinism. Kinds: generated testing, named regression. Under the
conditions in `Settled policies` §5, two builds are deeply equal as
input-shaped state, as parsed state, and as converted tables.

- Method: build each generated call sequence twice in one process. Between
  the two builds, change the system time with Bun's `setSystemTime`, build an
  unrelated scenario, and parse a handwritten state that draws on Faker and
  advances the repository id counter. Compare all three representations.
- Tripwires: spies on `faker.date.recent`, `faker.date.between`,
  `faker.number.int`, `faker.internet.email`, and `faker.git.commitSha` record
  zero calls during build, parse, and conversion of a built state; a
  handwritten repository without an `id`, parsed before and after, receives
  consecutive ids, showing that the builder did not touch the counter.
- Captured default: `faker.lorem.paragraphs` cannot be spied. The
  enforceable boundary is structural: blob `content` is required by the input
  schema and type, and a test asserts that every blob row of every generated
  state has its own string `content`.
- Negative controls: appending a handwritten organization with no email and
  no installation makes the spies fire and the two parses differ; a handwritten
  blob without `content` parses to different content twice.

`INV-6` Actor header round trip. Kinds: generated testing, named regression,
runtime integration. For every login the builder accepts, parsing
`actorHeaders(handle)` with the existing request-actor parser yields
`{kind: 'user', login}`, and resolving it against the scenario's users yields
that user; `anonymousFixtureActor` parses as anonymous.

- Login boundary regressions: lengths 1, 38, 39 (accepted), 40 and 77
  (rejected); empty; leading hyphen; trailing hyphen; doubled interior hyphen;
  whitespace; a control character; a non-ASCII letter; and two spellings
  differing only by case (second is `duplicate`).
- Negative controls: a test-local copy of the validator without the length
  check accepts the 77-character alternating name, which the real validator
  rejects; a header with different case resolves to anonymous.

`INV-7` Boundary direction: every module under `src/fixtures/` imports only
from the `C1` allow-list. Kind: named regression (a fitness test over import
specifiers that first asserts it found at least twelve modules and rejects a
sample forbidden import).

`INV-8` Preservation through parsing. Kinds: generated testing. For every built
state, each parsed row deeply contains its input row, the parsed arrays have
the same lengths as the input arrays (so nothing was synthesized), and every
handle's coordinates equal the coordinates of its row in the converted tables
under the production key helpers.

`INV-9` Attributes, ownership, and failure atomicity. Kinds: named regression,
generated testing, type tests.

- Each builder-owned key, at the top level and nested (for example
  `security_and_analysis.advanced_security.extra`), supplied inline, through a
  spread variable, and through an untyped object, fails with `invalid-input`.
- Lifecycle timestamps are accepted only in the allowed states.
- Mutating an input object, its `attributes`, or a nested array after the
  call, and after the build, leaves the scenario unchanged.
- The result, `initialState`, and handles are frozen at every depth; the
  caller's handle container is not.
- A caught failing call followed by further calls yields a state deeply
  equal to the same sequence without the failing call (generated over the
  `INV-2` model for all five recoverable operation codes). A branch rejects an
  invalid derived Git identity with `invalid-input` before advancing state.
  Aggregate `schema` failures abort publication. The `composition` boundary
  covers callback failure, asynchronous results and calls after closure.
  Neither boundary permits another operation on the same live composer.
- A retained composer, a call deferred with `queueMicrotask` from inside
  the callback, and a thenable return each fail with `composition`.
- Type tests (`tests/fixture-scenario.test-d.ts`): an organization handle is
  not an author; a plain object literal is not a handle; `attributes` rejects
  builder-owned keys in a literal; branch, tag, and blob inputs have no
  `attributes`; a blob input without `content` does not compile; the result's
  `initialState` is assignable to `simulation`'s `initialState`.

### Axioms (trusted assumptions)

- `A1` `node:crypto` SHA-1 is deterministic for equal input strings.
- `A2` Zod 4.6.7 `parse` is deterministic for inputs that reach no
  function-valued default, does not mutate its input, and returns new objects
  and arrays. `.default()` and `.prefault()` behave as recorded in
  `Surprises & discoveries`.
- `A3` `@aboviq/bun-test-cucumber` runs every scenario in
  `features/**/*.feature` with step definitions from `tests/**/*.steps.ts`.
- `A4` LemmaScript 0.6.23's Dafny translation of the kernels' constructs is
  faithful under `javascript-utf16`. The property tests and named regressions
  exercise the same TypeScript functions at runtime, including on unpaired
  surrogates, to detect translation drift.
- `A5` `simulation()` does not mutate the `initialState` it is given; it
  parses it. The `EP-M4` scenarios pass a deeply frozen state, which would
  throw on mutation.
- `A6` Dafny 4.11.0 on the development host and in CI give the same
  verdicts.

## Context and orientation

Simulacat Core is a TypeScript package that serves simulated GitHub REST and
GraphQL APIs from seeded state. Files a newcomer needs:

- `src/index.ts`: the public entry point. `simulation(args)` parses
  `args.initialState` with `githubInitialStoreSchema` and starts the foundation
  simulator.
- `src/store/entities.ts`: `githubUserSchema`, `githubInitialStoreSchema`,
  `GitHubStore`, `GitHubInitialStore` (exported as `InitialState`), and
  `convertInitialStateToStoreState`.
- `src/store/entities/*.ts`: one Zod schema per entity, plus `shared.ts`
  and `defaults.ts`. Store keys are `owner/name` (repository),
  `owner/repo:name` (branch), `owner/repo:qualifiedName` (ref),
  `owner/repo:sha` (commit), `owner/repo:path` (blob), `owner/repo#n` (issue),
  and `owner/repo!n` (pull request).
- `src/store/builders.ts`: the six existing single-entity builders.
- `src/store/actors.ts`: parses `x-simulacat-actor` values and resolves
  them against seeded users.
- `src/store/actions/`: the write spine from roadmap 1.3.1
  (`updateRepository`).
- `src/rest/utils.ts`, `src/rest/index.ts`, `src/extend-api.ts`: REST ref
  lookup. `src/graphql/converters/repository.ts`: GraphQL ref lookup.
- `tests/`: Bun tests; `features/` holds Gherkin files loaded by
  `tests/cross-owner-identity.features.test.ts`; step files match
  `tests/**/*.steps.ts`.
- `tests/support/documented-example*.ts`: executes every `tested-example`
  block of `docs/users-guide.md` against the packed package in a temporary
  consumer project. This is the end-to-end harness for the published API.
- `tests/documented-surface.test-d.ts`: pins public types through
  `make typecheck`.
- `.github/workflows/ci.yml`: the `verify` job runs `make spelling`,
  `make nixie`, `make all`, the audit gate, and `make build`. The separate
  `prove` job runs `make prove`.

Changes on `main` between the first draft's base (`c2e5ddc`) and the reconciled
revision that bear on this task:

- #141 migrated `zod` from 3 to 4 (`^4.6.7`): `.passthrough()` became
  `.loose()`, string-format helpers moved to `z.email()`, `z.url()`, and
  `z.iso.datetime()`, issue codes became string literals, and nested object
  defaults became `.prefault(...)`. Schema fields, keys, and defaults are
  otherwise unchanged.
- #132 moved the linting ADR to `docs/adrs/adr-0001-linting-strategy.md`
  and adopted ADR and RFC naming rules.
- #147 vendored `scripts/uv_gate.py`, removed the uv cache overrides from
  the `Makefile`, and added a byte-for-byte vendoring exemption to the
  `AGENTS.md` file-size rule.
- #142 and #146 added CI concurrency cancellation; several pull requests
  bumped pinned actions.
- The regenerated `typos.toml` is on `main`.
- No change touched store keys, REST or GraphQL ref lookup, the builders,
  or the tests this plan migrates.

Determinism inventory: every source of nondeterminism on the seed path, and
what the builder supplies so that it is never reached.

- User: `id`, `email`, and `created_at` (Faker). Supplied: sequence id,
  `<login>@users.simulacat.test`, clock.
- Organization: `id`, `email`, and `created_at` (Faker). Supplied likewise,
  with `<login>@orgs.simulacat.test`.
- Installation: synthesized per organization by the aggregate transform;
  `created_at` (Faker) and `updated_at` (wall clock and Faker). Supplied: one
  row per organization with `id`, `account`, `target_id`, `target_type`,
  `created_at`, and `updated_at`.
- Repository: `id` (module-global counter), `pushed_at`, `updated_at`, and
  `created_at` (Faker). Supplied: sequence id and clock.
- Branch: `commit.sha` (Faker). Supplied: coordinate-derived SHA.
- Commit: static defaults. Supplied anyway: SHA, message, author and
  committer identity and date, parents.
- Blob: `content` (captured Faker function). Supplied: required content.
- Issue and pull request: `created_at` and `updated_at` (Faker), `user`
  (the `octocat` fallback), and ids derived from numbers. Supplied: clock,
  author, sequence ids.
- Ref: no nondeterminism.

Terms used in this plan:

- Actor: the principal a request acts as, selected by the
  `x-simulacat-actor` header.
- Handle: a small frozen object that names one seeded entity by its kind
  and canonical coordinates.
- Composer: the object passed to the scenario callback.
- Planner: a pure function from scenario state and one input to a new state
  and handle, or violations.
- Kernel: a small pure production function whose contract is proven.
- Property test: a test of an invariant over many generated inputs.
- LemmaScript: a toolchain that translates TypeScript annotated with `//@`
  contracts into Dafny, whose verifier proves the contracts for all inputs.
- Canary: a deliberately false proof target used to show that the
  acceptance command really runs the prover.

## Interfaces and dependencies

Proof kernels (new, under `src/store/entities/`):

```typescript
// ref-name.ts
export type RefObjectType = 'commit' | 'tag';
export type RefNameResult =
  | {tag: 'ok'; qualifiedName: string; ref: string}
  | {tag: 'error'; reason: 'empty' | 'empty-name' | 'nested-namespace' | 'reserved'};
export type RefLookup = {tag: 'found'; qualifiedName: string} | {tag: 'missing'};
export function normalizeRefName(raw: string, objectType: RefObjectType): RefNameResult;
export function refLookupName(qualifiedName: string): RefLookup;
export function refLookupNameFromRestPath(path: string): RefLookup;

// numbering.ts
export type NumberRequest = {tag: 'auto'} | {tag: 'explicit'; value: number};
export type NumberResult =
  | {tag: 'ok'; value: number}
  | {tag: 'error'; reason: 'out-of-range' | 'in-use' | 'exhausted'};
export function allocateNumber(used: number[], request: NumberRequest): NumberResult;
```

Changed store and adapter modules:

- `src/store/entities/ref.ts`: transform delegates to `normalizeRefName`.
- `src/store/entities/shared.ts`: adds `coordinateString`.
- `src/store/entities/repository.ts`, `branch.ts`, `blob.ts`: use
  `coordinateString` for coordinates.
- `src/rest/utils.ts`: `normalizeGitRefPath` is replaced by a lookup built
  on `refLookupNameFromRestPath`; `src/rest/index.ts` and `src/extend-api.ts`
  call it, with no net line growth in `src/rest/index.ts`.
- `src/graphql/converters/repository.ts`: `normalizeRefLookup` is replaced
  by `refLookupName`.
- `src/index.ts`: exports the new public surface by name.

Fixture modules (new, under `src/fixtures/`, each under 400 lines):

- `handles.ts`: branded handle types and `FixtureActor`.

  ```typescript
  declare const handleBrand: unique symbol;
  type Handle<Kind extends string, Fields> = Readonly<{kind: Kind; [handleBrand]: Kind} & Fields>;
  export type UserHandle = Handle<'user', {login: string}>;
  export type OrganizationHandle = Handle<'organization', {login: string}>;
  export type OwnerHandle = UserHandle | OrganizationHandle;
  export type BranchHandle = Handle<'branch', {owner: string; repo: string; name: string}>;
  export type RepositoryHandle = Handle<'repository', {owner: string; name: string; defaultBranch: BranchHandle}>;
  export type TagHandle = Handle<'tag', {owner: string; repo: string; name: string}>;
  export type BlobHandle = Handle<'blob', {owner: string; repo: string; path: string}>;
  export type IssueHandle = Handle<'issue', {owner: string; repo: string; number: number}>;
  export type PullRequestHandle = Handle<'pullRequest', {owner: string; repo: string; number: number}>;
  ```

- `inputs.ts`: the strict Zod input schemas and the inferred
  `Scenario*Input` types (`Settled policies` §4).
- `coordinates.ts`: the validators of `Settled policies` §2.
- `state.ts`: `ScenarioTables` (the ten input-shaped arrays),
  `PolicyState` (`epochMs`, `tick`, and the five next-id counters), the
  immutable `ScenarioState`, and pure helpers `fixtureSha`, `timestampOf`, and
  `advance`.
- `numbering.ts`: the runtime guard `allocateRepositoryNumber` around the
  kernel (`INV-3`).
- `plan-accounts.ts`, `plan-repositories.ts`, `plan-git.ts`,
  `plan-collaboration.ts`: the planners.

  ```typescript
  export type PlanResult<HandleType> =
    | {ok: true; state: ScenarioState; handle: HandleType}
    | {ok: false; violations: readonly FixtureViolation[]};
  export const planIssue: (state: ScenarioState, input: ParsedIssueInput) => PlanResult<IssueHandle>;
  ```

- `integrity.ts`: `findStoreIntegrityViolations(tables)` over converted
  tables.
- `errors.ts`: `FixtureScenarioError` and `FixtureViolation`.
- `scenario.ts`: the composer, `buildFixtureScenario`, and
  `scenarioBranchSha`.

  ```typescript
  export type FixtureScenarioOptions = Readonly<{epoch?: string | undefined}>;
  export type FixtureScenario<Handles> = Readonly<{initialState: InitialState; handles: Handles}>;
  export type FixtureScenarioComposer = {
    user(input: ScenarioUserInput): UserHandle;
    organization(input: ScenarioOrganizationInput): OrganizationHandle;
    repository(input: ScenarioRepositoryInput): RepositoryHandle;
    branch(input: ScenarioBranchInput): BranchHandle;
    tag(input: ScenarioTagInput): TagHandle;
    blob(input: ScenarioBlobInput): BlobHandle;
    issue(input: ScenarioIssueInput): IssueHandle;
    pullRequest(input: ScenarioPullRequestInput): PullRequestHandle;
  };
  export const buildFixtureScenario: <Handles>(
    compose: (scenario: FixtureScenarioComposer) => Handles,
    options?: FixtureScenarioOptions
  ) => FixtureScenario<Handles>;
  export const scenarioBranchSha: <Handles>(lookup: {
    scenario: FixtureScenario<Handles>;
    branch: BranchHandle;
  }) => string;
  ```

- `actor-headers.ts`: `anonymousFixtureActor`, `actorHeaders(actor)`, and:

  ```typescript
  export type FixtureActorHeaders = Readonly<{'x-simulacat-actor': `user:${string}` | 'anonymous'}>;
  ```

- `index.ts`: the feature's barrel.

`buildFixtureScenario` runs the callback against a fresh composer, locks it,
rejects a thenable result, assembles the input-shaped state, runs the builder's
duplicate checks, parses a copy with `githubInitialStoreSchema`, converts it
with `convertInitialStateToStoreState`, runs `findStoreIntegrityViolations` on
the converted tables, deep-freezes the input-shaped state and returns it with
the handles.

Public additions to `src/index.ts`: `buildFixtureScenario`, `scenarioBranchSha`,
`actorHeaders`, `anonymousFixtureActor`, `FixtureScenarioError`, the two
kernels' functions and result types, and the handle, input, option, result,
actor, header, and violation types. The package is at 0.6.4 with no release
tag, so these are pre-1.0 additions with no compatibility obligations and no
compatibility layers.

Dependency inventory:

- Runtime: unchanged. `zod` `^4.6.7` (resolved 4.6.7) is the only library
  the new code uses, apart from `node:crypto`.
- Development, root: unchanged. `fast-check` `^4.9.0` is already present.
- Verification tools, isolated in `tools/prove/`: `lemmascript` `0.6.23`
  exactly, with a committed lockfile. Not managed by Dependabot; the pin moves
  only by a plan revision.
- Host tools for `make prove`: Dafny 4.11.0, .NET 8, Node `20 || >=22`, Git
  2.44 or later (needed by `lsc regen` merges; the host has 2.52.0).

Verification and configuration files (new): `lemmascript.json`,
`LemmaScript-files.txt`, `proofs/expected-targets.json`,
`proofs/src/store/entities/ref-name.dfy` and `.dfy.gen`,
`proofs/src/store/entities/numbering.dfy` and `.dfy.gen`,
`tools/prove/package.json`, `tools/prove/bun.lock`, `scripts/prove.mjs`, and
`scripts/check-proof-results.mjs`. Changed: `Makefile` (`prove` target),
`.github/workflows/ci.yml` (`prove` job), and, only if a linter or the compiler
would otherwise read `tools/prove/node_modules` or `proofs/`, the relevant
ignore list.

## Plan of work

Each milestone is a coherent plateau: it ends with every applicable gate green,
a commit, and an updated `Progress` entry. Do not start the next milestone
while the current one is red. Code follows Red-Green-Refactor. For proofs, a
correct theorem may verify at once; sensitivity is shown by the canary and the
mutation controls, not by requiring an initial failure. Compatibility decision
for every milestone: none; no aliases, shims, or dual implementations are
introduced.

### `EP-M0` Baseline and tool confirmation

Run the four standard gates on the untouched branch; record results and
`make test` wall time in `Artefacts and notes`. Confirm `dafny --version` is
4.11.0 and that `npm view lemmascript dist-tags.latest` is still `0.6.23`; if a
newer non-prerelease release exists, stop and revise the plan rather than
adopting it silently.

- Acceptance: results recorded. Recovery: nothing is committed.

### `EP-M1` Proof toolchain, ref canonicalization, and its proof

Outcome: one proven kernel decides ref names for the schema and both lookup
surfaces; `make prove` and the `prove` CI job exist and are green.

Red: add `tests/ref-name.test.ts` (named regressions and the `INV-1` property
against the kernel and the schema) and `tests/ref-lookup-agreement.test.ts`
(REST through both readers, and GraphQL, against a running simulator); extend
`tests/entities.test.ts`. Expect failures showing `qualifiedName`
`refs/heads/main` where `main` is expected, accepted malformed refs, and a 404
for a ref seeded by full name.

Green: add `src/store/entities/ref-name.ts` with its `//@` contracts; make
`githubRefSchema` delegate to it; replace both lookup helpers. Add the tool
workspace, `lemmascript.json`, the manifest, `scripts/prove.mjs`,
`scripts/check-proof-results.mjs`, the `prove` Makefile target (validated with
`mbake validate Makefile`), and the `prove` CI job. Generate the proof with
`lsc gen`, add the handwritten lemmas `PrefixFacts`, `NormalizeIdempotent`,
`NormalizeIdentity`, `LookupAgreement`, and `Witnesses`, and write
`proofs/expected-targets.json`. Write ADR 0004.

Refactor: keep the kernel free of imports; keep the schema transform to one
call and one conditional.

- Requirements: `MOCK-KEYS`, `D5`, `D15`, `D18`.
- Acceptance: the two test files pass; every existing test passes; `make prove`
  passes, including the canary; the four standard gates pass.
- Conformance check: the only behaviour changes are those in `Settled policies`
  §1; `src/rest/index.ts` has not grown; root manifests unchanged.
- Recovery: revert the milestone commits; nothing later depends on them yet.
- Delivery: this milestone is the first stacked pull request.

### `EP-M2` Coordinate agreement, number allocation, and the policy core

Outcome: schemas agree on coordinate trimming; the allocator is proven; tested
pure building blocks exist with no public builder yet.

Red: add `tests/coordinate-agreement.test.ts` (padded coordinates in
repository, branch, and blob rows now agree with the other schemas; padding
collisions fail loudly), `tests/numbering.test.ts` (named regressions and the
`INV-3` property, kernel and guard), `tests/fixture-coordinates.test.ts` (the
grammars of `Settled policies` §2, including the login boundaries of `INV-6`),
`tests/fixture-state.test.ts` (SHA format and stability, clock and id
arithmetic, purity of `advance`), and `tests/fixture-integrity.test.ts` (one
handwritten negative per violation code, and a valid state yielding no
violations). Expect schema assertion failures and module-not-found errors.

Green: add `coordinateString` and apply it; add
`src/store/entities/numbering.ts` with contracts, its proof file with
`Distinct`, `AppendPreservesDistinctness`, and `AllocateThenAppend`, and its
manifest and expected-target entries; implement `src/fixtures/coordinates.ts`,
`state.ts`, `numbering.ts`, `integrity.ts`, and `errors.ts`.

Refactor: keep each function within the lint limits (70 lines, four parameters,
complexity 8, nesting depth 3). The integrity checker is a table of small rule
functions combined with `flatMap`.

- Requirements: `MOCK-CLOCK`, `MOCK-KEYS`, `D3`, `D6`, `D8`, `D10`.
- Acceptance: the five suites pass; `make prove` passes with both kernels;
  the four standard gates pass.
- Conformance check: the only schema behaviour change is coordinate
  trimming; `src/fixtures/` imports only from the `C1` allow-list.
- Recovery: revert the milestone commits; `EP-M1` remains a valid plateau.

### `EP-M3` Scenario builder and actor headers

Outcome: `buildFixtureScenario`, `scenarioBranchSha`, the handles, and
`actorHeaders` are published, with unit, property, type-level, and boundary
tests.

Red: add `tests/fixture-scenario.test.ts` with named regressions:

1. A user, an organization with that user as a member, an
   organization-owned repository, and a user-owned repository build; the
   member's `organizations` lists the organization; the organization has one
   installation with both timestamps.
2. A repository seeds its default branch, ref, and root commit with one
   SHA; `defaultBranch: 'trunk'` is honoured.
3. A branch from `main` gets a commit whose parent is the main tip, with the
   given author.
4. An issue then a pull request get numbers 1 and 2; an explicit issue
   number 10 followed by an omitted number yields 11.
5. A fork shares the parent's ancestry; a pull request in the parent whose
   head is the fork's branch resolves both refs.
6. A lightweight tag has `ref` `refs/tags/v1` and `object.type` `commit`; a
   blob is keyed by path.
7. `attributes` sets a closed issue's `closed_at` and a repository's
   `topics`.
8. Failures, each asserting `code` and `entity`: duplicate login, including
   a different-case duplicate across a user and an organization; duplicate
   repository, including by case; a tag named like a branch; a handle whose
   coordinates are not seeded; a handle from another scenario whose coordinates
   are seeded (accepted, by `D7`); a used, zero, fractional, non-finite, or
   out-of-range number; a pull request whose head is its base, or whose base is
   in another repository; a `from` branch in another repository; an invalid
   coordinate of each kind; a title empty after trimming; calls after lock; a
   thenable result.

Add `tests/fixture-scenario-properties.test.ts` (`INV-2`, `INV-4`, `INV-8`),
`tests/fixture-determinism.test.ts` (`INV-5`),
`tests/fixture-attributes.test.ts` and `tests/fixture-atomicity.test.ts`
(`INV-9`), `tests/fixture-actor-headers.test.ts` (`INV-6`),
`tests/fixture-boundaries.test.ts` (`INV-7`),
`tests/support/fixture-integrity-oracle.ts`,
`tests/support/fixture-scenario-arbitraries.ts`, and
`tests/fixture-scenario.test-d.ts`. Expect missing-export failures.

Green: implement `handles.ts`, `inputs.ts`, the four planner modules,
`scenario.ts`, `actor-headers.ts`, and `index.ts`; export from `src/index.ts`.

Refactor: split any module nearing 400 lines; every composer method follows one
path (validate input, resolve handles by coordinates, call one planner, commit
or throw).

- Requirements: `RM-1.3.2`, `MOCK-SEED`, `API-FIX`, `C1` to `C8`, `D1` to
  `D14`.
- Acceptance: all new suites pass; `make typecheck` compiles the type test;
  `make docs-check` reports zero warnings.
- Conformance check: integrity is checked on converted tables (`C2`); no
  store actions or issue twins (`C8`); no authorization semantics (`C4`).
- Recovery: revert the milestone commits; `EP-M2` remains a valid plateau.

### `EP-M4` Behavioural, end-to-end, and migration acceptance

Outcome: the builder is shown working through real HTTP, through the packed
package in a consumer project, and on a migrated real test.

First commit (refactor, `R7`): move the example handler table from
`tests/support/documented-example-execution.ts` into
`tests/support/documented-example-handlers.ts`; behaviour unchanged.

Red: add `features/actor-aware-fixtures.feature` (below) and
`tests/actor-aware-fixtures.steps.ts`, with a tagged `After` hook that closes
the server. Run `bun test tests`; expect undefined-step failures for the new
feature only. Add the `actor-aware-fixture-scenario` example to
`docs/users-guide.md` with its `tested-example` marker; expect the
documentation inventory test to fail.

Green: implement the steps (build a scenario, start
`simulation({initialState}).listen(0)`, request with `actorHeaders`); register
the example's handler and JSON contract. Migrate the fixture in
`tests/rest-request-urls.test.ts` to a scenario, deriving expected commit URLs
from `scenarioBranchSha`; its URL-shape assertions are otherwise unchanged.

Feature text, at `features/actor-aware-fixtures.feature`:

```gherkin
@actor-aware-fixtures
Feature: Actor-aware fixture scenarios seed coherent, attributable state

  Background:
    Given a fixture scenario where user "alice" is a member of organization "acme"
    And fixture organization "acme" owns repository "widgets" with branch "feature/login"
    And fixture user "alice" opened issue "Login fails" in "acme/widgets"
    And fixture user "alice" opened pull request "Fix login" from "feature/login" in "acme/widgets"
    And a simulator seeded from the fixture scenario

  Scenario: The fixture actor is the authenticated user
    When the client requests GraphQL viewer as fixture actor "alice"
    Then the GraphQL viewer login is "alice"
    And REST "/user" as fixture actor "alice" returns login "alice"

  Scenario: Anonymous requests are not authenticated
    When the client requests REST "/user" as the anonymous fixture actor
    Then the fixture response status is 401

  Scenario: Issues and pull requests share the repository number sequence
    Then REST issue 1 in "acme/widgets" has title "Login fails" and author "alice"
    And REST pull request 2 in "acme/widgets" has title "Fix login" and author "alice"

  Scenario: Pull request refs resolve to the seeded branches
    Then REST pull request 2 in "acme/widgets" has head ref "feature/login"
    And the head SHA of fixture pull request 2 equals the SHA of REST ref "heads/feature/login"
    And the base SHA of fixture pull request 2 equals the SHA of GraphQL ref "refs/heads/main"

  Scenario: Fixture-built repositories accept writes through the shared action
    When the client PATCHes repository "acme/widgets" with description "Seeded by scenario"
    Then GraphQL repository "acme/widgets" has description "Seeded by scenario"
```

The last scenario reuses the step phrases of
`tests/shared-domain-writes.steps.ts`; if those steps cannot share this
feature's state, add "fixture" variants instead.

- Requirements: `RM-1.3.2-S`, `ARCH-SEAMS`, `API-FIX`, `D17`.
- Acceptance: `make test` passes, including the feature, the documentation
  example against the packed package, and the migrated test.
- Recovery: revert the milestone commits; `EP-M3` remains a valid plateau.
- Delivery: `EP-M2` to `EP-M4` form the second stacked pull request.

### `EP-M5` Verification closure

Outcome: every obligation in the `Verification plan` has recorded evidence that
it can fail.

Run the four mutation controls through `lsc regen` on scratch copies and record
each failing obligation; record the canary transcript with and without
`--slow`; record property classification statistics and each negative control's
observed failure; confirm that `proofs/` additions contain no forbidden
construct and that `proofs/expected-targets.json` matches the final run log;
confirm a green `prove` job in CI.

- Acceptance: `make prove` and the four standard gates pass;
  `Artefacts and notes` holds the evidence for every invariant and lemma.
- Recovery: if any obligation is blocked, follow the proof tolerance: stop
  and report; do not ship a substitute silently.

### `EP-M6` Documentation and delivery closure

Update, with minimal, evidence-based changes:

- `docs/users-guide.md`: "Composing actor-aware fixture scenarios" around
  the tested example: coordinates, numbering, forks, tags, blobs, attributes,
  failure atomicity, reproducibility conditions, error codes.
- `docs/developers-guide.md`: the `src/fixtures/` boundary, planners and
  the composer transaction, the two oracles, `make prove` with its trust
  boundary and the `--slow` rule, how to change a kernel with `lsc regen`, and
  a checklist for adding an entity kind.
- `docs/api-reference.md`: the new exports, the ref policy and its
  limitations, coordinate trimming.
- `docs/architecture.md`: the fixtures module, the kernels as the shared
  path for future create actions (`D4`).
- `docs/repository-layout.md`: `src/fixtures/`, `proofs/`, `tools/prove/`,
  and the LemmaScript configuration files.
- `docs/contents.md`: link this plan and ADR 0004.
- `AGENTS.md`: note under "Tooling Defaults" that `lsc` runs under Node.
- `CHANGELOG.md`: "Added" and "Changed" entries under the unreleased 0.6.5
  heading, with migration text for refs and coordinates.
- `docs/roadmap.md`: mark 1.3.2 done with a "Delivered:" note.

Search for stale claims and reconcile each hit:

```bash
rg -n "buildRepositoryFixture|fixture builders|qualifiedName|normalizeGitRefPath" \
  docs README.md --glob '!docs/execplans/**'
```

Then run every gate, including `make docs-check`, `make markdownlint`,
`make nixie`, `make spelling`, and `make prove`.

- Acceptance: all gates pass; roadmap entry checked.
- Conformance check: reconcile every discovery against `Conformance basis`;
  set `Status: COMPLETE` only when no deviation is unrecorded.
- Delivery: `EP-M5` and `EP-M6` form the third stacked pull request.

## Concrete steps

Working directory: the repository root of this worktree. Use `pipefail` so a
failed gate cannot appear to pass through `tee`. Gates run sequentially.

```bash
set -eo pipefail
BRANCH=$(git branch --show-current | tr '/' '-')
make check-fmt 2>&1 | tee /tmp/check-fmt-simulacat-core-$BRANCH.out
make typecheck 2>&1 | tee /tmp/typecheck-simulacat-core-$BRANCH.out
make lint 2>&1 | tee /tmp/lint-simulacat-core-$BRANCH.out
make test 2>&1 | tee /tmp/test-simulacat-core-$BRANCH.out
make prove 2>&1 | tee /tmp/prove-simulacat-core-$BRANCH.out
```

`make prove` applies from `EP-M1` onwards. Documentation milestones add, in
order:

```bash
set -eo pipefail
BRANCH=$(git branch --show-current | tr '/' '-')
make docs-check 2>&1 | tee /tmp/docs-check-simulacat-core-$BRANCH.out
make markdownlint 2>&1 | tee /tmp/markdownlint-simulacat-core-$BRANCH.out
make nixie 2>&1 | tee /tmp/nixie-simulacat-core-$BRANCH.out
make spelling 2>&1 | tee /tmp/spelling-simulacat-core-$BRANCH.out
```

Proof maintenance commands, run from the repository root with the tool
workspace's binary:

```bash
tools/prove/node_modules/.bin/lsc gen --backend=dafny src/store/entities/ref-name.ts     # first generation only
tools/prove/node_modules/.bin/lsc regen --backend=dafny src/store/entities/ref-name.ts   # after any kernel edit
tools/prove/node_modules/.bin/lsc check --backend=dafny --slow                           # what make prove runs
```

Focused runs, by milestone:

```plaintext
EP-M1 red:   bun test tests/ref-name.test.ts tests/ref-lookup-agreement.test.ts -> refs/heads/main != main; 404
EP-M1 green: same command -> all pass; make prove -> canary rejected, 13 verified, 0 errors
EP-M2 red:   bun test tests/coordinate-agreement.test.ts tests/numbering.test.ts -> padded owner kept; missing module
EP-M2 green: same command -> all pass; make prove -> two files, 0 errors
EP-M3 red:   bun test tests/fixture-scenario.test.ts -> buildFixtureScenario is not exported
EP-M3 green: bun test tests/fixture-*.test.ts -> all pass; make typecheck -> 0 errors
EP-M4 red:   bun test tests -> undefined steps for @actor-aware-fixtures only; documentation inventory mismatch
EP-M4 green: make test -> all pass
```

The verified-target counts are those observed in the planning spike and are
indicative; the binding check is the expected-target reconciliation.

## Validation and acceptance

The work is accepted when all of the following hold. Each item belongs to this
task's scope.

1. `make check-fmt`, `make typecheck`, `make lint`, and `make test` pass at
   every milestone boundary; `make prove` passes from `EP-M1` onwards, locally
   and in the `prove` CI job on the final commit; `make docs-check`,
   `make markdownlint`, `make nixie`, and `make spelling` pass at `EP-M6`.
2. `make prove` reaches Dafny for every expected target, rejects the canary
   for its false postcondition, and reports no drift.
3. `features/actor-aware-fixtures.feature` passes, having first been seen to
   fail with undefined steps.
4. The `actor-aware-fixture-scenario` users-guide example runs against the
   packed package and prints JSON whose `/user` login is `alice` and whose pull
   request number is `2` with head ref `feature/login`.
5. `tests/rest-request-urls.test.ts` passes on a builder-made fixture.
6. Each invariant and lemma has its non-vacuity evidence recorded.
7. `docs/roadmap.md` marks 1.3.2 done, and ADR 0004 and the changelog
   describe the two behaviour changes.

## Idempotence and recovery

Every step can be re-run. Gates write only `/tmp` logs, `.lemmascript/`
(ignored by Git), and deterministic generated files. `lsc gen` and `lsc check`
regenerate `*.dfy.gen`; a hand-maintained `.dfy` is changed only by hand
additions or `lsc regen`. If `regen` reports a conflict it leaves the proof
unchanged and writes `*.dfy.merged`; inspect it, repair, and re-run; never
delete a proof to regenerate it. Each milestone is one or more commits, rolled
back with `git revert` without touching earlier plateaus. Scratch work lives
under `/tmp/scratch-1-3-2/` and is never committed.

## Artefacts and notes

Revision 3 baseline on 2026-12-20 at `769c9c3`, before implementation:

- `make check-fmt`, `make typecheck`, `make lint`, and `make test` passed
  sequentially. The suite passed 499 tests in 144.85 seconds. Repeat with CPUs
  0 to 3, `RAYON_NUM_THREADS=2`, `GOMAXPROCS=2`, and `UV_THREADPOOL_SIZE=2` for
  the timing comparison.
- A frozen installation reported LemmaScript 0.6.23. Dafny reported 4.11.0.
  The isolated audit reported two moderate minimatch advisories.
- The 120-second canary returned zero with "gen-check only" without
  `--slow`. With it, Dafny rejected `canary_ensures` with one postcondition
  error and exit 1.
- Ref verification passed `PrefixFacts`, `normalizeRefName_ensures`,
  `NormalizeIdempotent`, `NormalizeIdentity`, and `LookupAgreement`. The
  journal records five failed `Witnesses` runs, two beyond the three-attempt
  limit. The delegated run was stopped. Direct result equality, calls to the
  normalization contract, field comparisons, concrete prefix assertions, and a
  tag discriminator assertion did not close the proof. In particular, Dafny did
  not establish that the short tag `v1.0.0` yields `refs/tags/v1.0.0`. No
  counterexample was reported. Under the exception, explicit prefix comparisons
  alone still failed. Comparing the differing characters at offsets zero and
  five proved both inequalities. All ref obligations then passed (16 verified).
  Extracting `namedRef` and `otherRef` for complexity limits and checking empty
  REST paths raised the total to 17 verified.
- The allocator journal records four runs for three proof variants. The
  initial generated baseline ran twice, differing only by the UTF-16 header.
  The second variant added prefix maximum and membership invariants. The third
  added bounds and whole-sequence membership. Dafny could not preserve
  `max <= MAX_ISSUE_NUMBER` or establish that the predecessor of the result
  occurs in `used`. No counterexample was reported. Under the exception,
  asserting each element's membership, indexing the non-empty sequence at zero,
  and giving an index witness for each element established the maximum and
  successor bounds. Adding `AppendPreservesDistinctness` and
  `AllocateThenAppend` completed the allocator spike (6 verified, 0 errors).
- Scratch mutations through `lsc regen` all exited 1. Adding two violated
  range, empty input, and successor guarantees. Starting at one violated the
  loop invariants on entry. Removing the two ref guards first exposed the
  corresponding failure reasons. Putting canonical validity first in the
  contract also exposed non-emptiness and forbidden-prefix violations. Repeat
  on the shipped pair in `EP-M5`.

### Production verification on 20 December 2026

The first scratch run omitted `lemmascript.json`. The standalone regenerator
printed `Created` and checked fresh translations without the maintained
annotations. Its four failures did not establish the named controls. For each
final repeat, copy `lemmascript.json`, the shipped TypeScript file, its
maintained `.dfy` and the `.dfy.gen` ancestor with their repository paths
intact. This preserves the proof directory and UTF-16 semantics. Change only
the TypeScript source, run `lsc regen --backend=dafny` on it and require
`Gen changed. Three-way merging...` and `Merged` before verification.

All four repeats exited 1. Locations refer to the merged scratch files. The
controls left the repository proofs unchanged.

| Mutation                      | Failed obligation                                                            | Dafny errors |
| ----------------------------- | ---------------------------------------------------------------------------- | ------------ |
| Advance by two                | `numbering.dfy` lines 33 and 38, range and empty sequence returning one      | 3            |
| Initialize the maximum to one | `numbering.dfy` lines 53 and 55, membership and prefix witness on loop entry | 2            |
| Accept an empty name          | `ref-name.dfy` line 78, non-empty qualified name                             | 2            |
| Accept a nested namespace     | `ref-name.dfy` line 80, exclusion of branch and tag prefixes                 | 4            |

The false canary with a 120-second manifest timeout printed
`timeout 120s > 60s, gen-check only` and exited 0 without `--slow`. With
`--slow`, Dafny rejected `canary(n) == n + 2` with zero verified and one error.
The production gate checks this failure before running both kernels. The
verifier inventory covers ten ref targets and five numbering targets. Dafny
verified 17 and eight declarations respectively. The audit returned zero
findings. Inspection of the maintained proof additions found no assumptions,
axioms, disabled verification or bodyless declarations.

Classification used the same five property suites with seed 13,101 and
observation counters in scratch copies. All 26 tests passed.

- `INV-1` runs seven classes separately, 40 each, so each accounts for
  14.3% of the 280 runs. Both HTTP readers and GraphQL resolve the same branch
  and tag. The two ref mutations exercise `L1`; its concrete witnesses and
  lookup agreement also run in the proof gate.
- `INV-2`, `INV-4` and `INV-8` exercised 2,647 generated calls across 200
  programs, each starting with an organization, a member, a repository, a fork
  and a cross-owner pull request. Every program includes all eight kinds. The
  same programs compare converted coordinates, input containment and array
  lengths, including caught failures. Both oracles reported the expected error
  on each of 200 corruptions. Counts were 16 unknown blob repositories, 21
  unknown owners, 19 unknown authors, 14 unknown memberships, 18 wrong
  installations, 27 missing heads, 15 wrong head SHAs, 14 foreign bases, 17
  dangling parents, 14 padded collisions and 25 case-only duplicates.
- `INV-3` exercised 249 stored issues and 251 stored pull requests across
  all eight boundary values. The 500 mixed sequences contained 965 automatic,
  1,150 valid explicit and 851 invalid requests. Removing integrality checks
  shrank the stored and requested counterexamples to `[1.5,false]` and
  `[[1.5]]`. The two allocator mutations exercise `L2`. `L3` uses that result
  to prove distinctness after append.
- `INV-5` replayed the 200 programs across clock and counter changes.
  Handwritten incomplete organization and blob controls exposed generated
  defaults, while the composed states remained identical.
- `INV-6` generated 50 hyphenated and 50 plain logins. The grammar alone
  admitted the 77-character control, the full schema rejected it and a
  case-changed header resolved as anonymous.
- `INV-7` rejected a sample forbidden import while scanning the production
  fixture modules.
- `INV-9` compared runs with and without caught call failures, including
  duplicate, invalid-number, invalid-input, unknown-reference and
  invalid-relation errors. Separate controls rejected incompatible lifecycle
  fields, nested unknown keys, asynchronous callbacks and retained calls. Type
  checks cover the omitted and wrongly typed handles. Schema failures at final
  conversion and callback aborts terminate the build, so those failures are
  outside the recoverable call model.

Planning-time evidence, 2026-12-06 (scratch workspace; not committed):

```plaintext
lsc version                              -> 0.6.18
dafny --version                          -> 4.11.0+fcb2042d6d043a2634f0854338c08feeaaaf4ae2
lsc check --backend=dafny --slow
  ref-name.ts                            -> Dafny program verifier finished with 13 verified, 0 errors
  numbering.ts                           -> Dafny program verifier finished with 6 verified, 0 errors
canary (120 s), lsc check                -> "gen-check only", exit 0
canary (120 s), lsc check --slow         -> "a postcondition could not be proved", 0 verified, 1 error, exit 1
mutation max + 2                         -> postconditions on range and empty sequence not proved
mutation initial maximum 1               -> loop invariant not proved on entry
mutation without empty-name check        -> postcondition |qualifiedName| > 0 not proved
mutation without nested-namespace check  -> postcondition on refs/heads/ and refs/tags/ prefixes not proved
bun audit (tool workspace)               -> 2 moderate (minimatch)
```

Milestone evidence is appended here as work proceeds.

## Signposted documentation and skills

Read before starting:

- `AGENTS.md` for code style, file size, commit, and gate rules.
- `docs/developers-guide.md` §Linting rules and §Testing expectations.
- `docs/architecture.md` §State model and §Extension seams.
- `docs/api-reference.md` §Exported fixture schemas.
- `docs/documentation-style-guide.md` for ADR naming and structure, and
  `docs/adrs/adr-0001-linting-strategy.md` as the local example.
- `docs/mocking-services-with-simulacrum-actors-and-stable-keyset-connections.md`
  §5, §6, §9, §23, and §25.
- `docs/complexity-antipatterns-and-refactoring-strategies.md`.
- `docs/execplans/1-3-1-shared-domain-actions-for-write-behaviour.md`.
- LemmaScript at commit `9ca0e126d1c8ddbfdf7bae574c487de4df13c05f`
  (<https://github.com/midspiral/LemmaScript>): `SPEC.md` §2 and §7,
  `SPEC_DAFNY.md`, `DESIGN_STRINGS.md`, `DESIGN_CONFIG.md`, and `AGENTS.md`
  ("Regen, don't rm").

Skills to load during implementation:

- `execplans` to keep this document current.
- `hexagonal-architecture` for the `src/fixtures/` boundary: protect it
  with the fitness test and pure planners, not a pattern transplant.
- `typescript-router`, then `typescript-types-and-apis`,
  `typescript-data-and-state`, `typescript-boundaries-and-validation`,
  `typescript-errors-and-outcomes`, and `typescript-testing`.
- `zod4-typescript` for the input schemas and error handling.
- `fast-check` for the model, corruption, and round-trip properties.
- `typescript-verification` and `lemmascript` for the proofs; the installed
  skill describes an older release, so the pinned commit's documents take
  precedence where they differ.
- `biome-typescript` and `typescript-quality-tools` when a lint rule fires.
- `codegraph-mcp` before touching `src/store/entities/ref.ts`,
  `src/rest/utils.ts`, `src/graphql/converters/repository.ts`, and
  `src/index.ts`.
- `en-gb-oxendict-style`, `commit-message`, and `pr-creation`.

## Outcomes & retrospective

The three layers deliver ref normalization, composition and verification in
that order. The public example exercises the installed package on a loopback
server. The six existing individual builders retain their signatures. The only
intentional changes to existing seed behaviour are ref normalization and
coordinate trimming. The shared write test uses the existing action. No root
dependency or lockfile change was required by the fixture work.

### Delivery review and budget reconciliation

Stack 165 preserves the three approved delivery units. The independent
[ref plan](1-3-2-ref-canonicalization.md) owns the baseline and `EP-M1`. The
[composition plan](1-3-2-scenario-composition.md) owns `EP-M2` through `EP-M4`.
This document retains all acceptance criteria and requires review of the
cumulative implementation as well as `EP-M5` and `EP-M6`. The two layer plans
duplicate no budgets and waive no obligations.

The launcher advanced to `abc9e93` with maintainer documentation for both Node
launchers. Replay preserved that guidance. The first nine patches matched
exactly. The second layer's ref type documentation moved earlier, alongside the
ref policy. User and developer documentation moved alongside the behaviour it
describes. The withdrawn braces exception was already removed by prerequisite
commit `ea2ea4b`. This work leaves it retired.

Review exposed two weaknesses in the proof text check. Splitting a set
comparison across lines could make a specification look like a proof body.
Collecting unrelated additions into one string could hide generated lines
inside a comment. New regressions failed before repair and distinguish generic
return types, pending specification operands, statement and empty bodies, and
multiline comments. This is a conservative style check. Dafny verification and
the zero-finding audit are still mandatory. Replacing a generated header failed
the additions-only check, so the proof descriptions are prepended and all
generated lines remain intact.

The launcher advanced again to `15d291c`. Both implementation diffs were
byte-identical after replay. The inherited launcher tests added 78 net lines.
Reusing them avoided a second shutdown harness in the fixture suite.

After the audit prerequisite merged into main, the launcher was replayed at
`1c7b61b`. Its Git tree matched `15d291c` exactly. The new comparison excludes
the audit tests and the withdrawn exception document. That deletion had
previously reduced the net documentation count.

Before the launcher merged, the comparison against `167a0bd` measured 5,352 net
code lines in 63 files and 536 documentation lines in 12 files. Counting the
inherited launcher executable too gave 5,405 lines in 64 files.

On 21 December 2026 the launcher merged as `9666b0e` with the same tree as
`1c7b61b`. GitHub retargeted the stack to main. Both implementation patches
remained byte-identical after replay. That comparison gave 5,120 net code
lines. Review repairs for trailing dots, padded default branches and throwing
callback result getters reused existing schemas and test helpers. They added 86
net lines without adding files. The subtotal was 5,206 net code lines in 60
files.

The original 174.85-second test limit was exceeded on several runs. Three
samples with 625 tests took 176, 255 and 225 seconds. The two scenario
properties took under two seconds combined in each sample. Cutting the 200 runs
per property could not recover the excess.

To isolate the timing difference, compare against the merged launcher. Its
additional installed command checks are absent from the original baseline.
Repeating the original baseline took 124.83 seconds, including 47.34 for the
guide examples. With identical CPU settings, consecutive runs of the repaired
composition branch and merged main took 216.39 seconds for 627 tests and 203.77
seconds for 499 tests. Guide examples accounted for 121.21 and 127.68 seconds
respectively. The increase over the current base was 12.62 seconds. This
comparison is diagnostic only.

The original 174.85-second limit remains in force. After aligning GraphQL
default branch lookup and the independent oracle with the integrity check,
`make test` at `9945d78` passed 627 tests in 127.47 seconds under the `EP-M0`
CPU settings. The verification layer has identical `src` and `tests` trees.
Both padded-default regressions failed before the lookup repair and passed
afterwards. All property counts and proof controls remain intact.

At `ff64fbc`, exact legacy ref matches take priority over the trimmed fallback.
Both new regressions failed before this change. All 629 tests passed in 114.60
seconds after it.

The review at `ff64fbc` identified two missing rejection tests. Removing the
unknown-member and duplicate-blob guards separately failed the corresponding
new tests. After restoration, all 631 tests passed in 108.16 seconds at
`2f3675f`. Reusing the scenario helpers cost 26 lines. Linking the helper
signatures and explaining default ref precedence added 14 guide lines.

On 22 December the stack moved to `fc06658`, which added only the Concordat
enrolment file. The proof runner now shares inventory validation with its
result checker. One new test file covers CLI failures and a disposable Git
index. Removing or weakening 18 acceptance checks separately produced 18
expected test failures. Checking the actual companion path avoided a false
positive from a source excerpt in the error report. At `866f8ed`, 644 tests
passed in 114.81 seconds with the original CPU settings. The added coverage,
module documentation and shared validation cost 146 net code lines. The total
was 5,352 net code lines in 61 files.

At `2f6bb14`, a seeded child process isolates the captured blob default. Two
executions produced identical output hashes. The organization control checks
two controlled email values. Reusing the shared seed and the existing schema
kept the change to 24 net lines and one new helper. All 645 tests passed in
157.94 seconds. The subtotal was 5,376 net code lines in 62 files, leaving 224
lines and six files.

The verification review tightened `C1` and `INV-9`. The import scan matches
actor specifiers to TypeScript declarations and checks the original binding
name. One shared matrix exercises reserved keys on each valid operation and
inside attributes, including each nested security feature. A mapped type checks
all composer inputs without repeating a declaration per field. Reuse of the
existing three test files added 157 net lines and no files. The subtotal was
5,533 net code lines in 62 files.

The next proof review added 33 net lines in existing files. Sharing the
declaration matcher and using two table-driven tests kept the checker and
regression coverage within the revised ceiling. The REST postcondition now
requires a non-empty qualified name for every successful lookup. With the
production manifest, regeneration and verification rejected three independent
mutations that removed the empty-name guard, removed the nested-prefix guard,
or returned an empty qualified name on success.

The testing follow-up reused the forbidden-construct matrix to check each
spelling as both executable code and a comment. Removing each of the five
patterns independently failed the focused suite. Direct empty tag and REST
examples shared the existing empty-name test. These changes cost nine net lines
and no new files.

The fixture formatter reuses the simulator's `requestActorHeader` constant so
that callers can send the selected actor without duplicating the wire name. The
simulator retains responsibility for resolving the actor. Documenting this
import rule once and linking to it cost eight net documentation lines. The test
header now names the exception without adding code lines.

After #166 landed, the replay onto `5ec27ad` kept both public export groups and
moved the review-reply handler into the extracted handler module. Both guide
examples retain separate observation contracts. The architecture guide keeps
the allocator and composer descriptions alongside the new ADR 0004 link.
Logging and comment writes already occupy 0002 and 0003. The type-test conflict
retained both the ownership checks and the ref variant checks. No lockfile
conflicted.

The inline Dafny body check reuses the pending-operand predicate. The same loop
checks single-line and multiline bodies and rejects set operands without a
body. Sharing the public type-test module avoided another file. These repairs
and the replay added 18 net code lines against the new base.

The Git and collaboration planners share a branch-tip lookup. Reusing the
repository comparison and row coordinates kept the complexity repair to one net
line across the two existing modules.

The proof checker now rejects quoted strings spanning generated obligations and
the false verification attribute. It accepts empty and non-empty bodies after
specifications. These three regression cases failed before the repair. The REST
matrix exercises encoded and slash paths with full refs. Replacing the adapter
with prefix stripping alone still passed HTTP tests because the selector also
normalizes names. The direct adapter control rejected the unchanged full path
where a short name was required. Sharing fixture data, route generation and
property counters kept all seven generated classes and offset most of the new
checks. The 0.7.0 guide covers direct upgrades from 0.6.4 alongside the 0.6.5
guide.

The replay onto `9be944a` incorporated the Concordat language metadata. The
same reply-invariant test timed out on clean main and the candidate under
contention. No timeout or property count changed. The ref layer then passed 652
tests in 125.82 seconds and composition passed 762 tests in 112.367 seconds
under the original CPU settings.

On 25 December, the root advisory exception expired. Prerequisite #171 removed
both root exceptions by upgrading minimatch and adapting TypeDoc. The three
feature layers replayed without conflicts above `798fe2c`. Measure the feature
against that prerequisite to exclude its independent tool changes. On 27
December, #171 landed as `74b9571`. Its tree matches `798fe2c`. Both lower
layers retained identical trees and patch series on replay, and the top layer
replayed without conflicts. The root manifest and lockfile now match main
across all three layers. The isolated proof workspace still reports its own
advisories.

The scanner now checks compact declarations separately, ignores parameter
defaults and distinguishes closing cardinality bars from pending operators.
Replacing the line-based helpers saved 21 lines, offsetting 20 regression test
lines without reducing proof coverage. A subsequent comparison of two
cardinalities exposed a second false acceptance. Counting paired bars apart
from disjunction and simplifying the delimiter lookup saved two further
implementation lines. Six net test lines cover preconditions, postconditions
and disjunction, using the existing cases. The ref layer passed 657 tests in
93.50 seconds and composition passed 767 in 96.14 seconds. The verifier checked
17 ref and eight numbering declarations with zero audit findings.

On 26 December, the proof scanner rejected a valid quoted comparison and
accepted a bodyless multiset comparison. Preserve a neutral operand for
literals and treat the multiset keyword as requiring an operand. Grouping
modifier cases by declaration kind and sharing the cardinality matrix kept the
change at zero net lines. Both scanning modes now check strings, characters,
cardinalities and multisets under both contract clauses with and without a
body. The guide lists Bun 1.3.11 alongside the proof prerequisites.

The ref layer passed 658 tests in 165.751 seconds elapsed on repeat. Under
contention the determinism test exceeded five seconds on the composition layer.
It passed in 401 milliseconds alone. The repeat passed all 768 tests in 219.481
seconds elapsed. The hosted run took 128.60 seconds for the tests and 149
seconds for the combined gate. The hosted comparison is supplementary. Keep the
original local timing limit, timeout and all 200 generated programs.

On 28 December, all three layers replayed cleanly over #176 at `cd6fd27`,
retaining its GraphQL trace label and media type handling. The scanner now
stops at sibling declarations, skips match arms and protects the generated
signature and specification from insertions. Inserting either `|| true` or
`requires false` into the REST companion failed validation. Sharing the
verification log reader and grouping regression cases saved one net line across
the repair, without removing proof targets.

The pagination case timed out three times under Bun 1.4.4 and passed alone.
Clean main timed out in a different queued write test. Using the CI pin, Bun
1.3.11, with the same CPU settings and unchanged timeout, the ref layer passed
660 tests in 160.751 seconds and composition passed 770 in 180.771 seconds. The
complete stack passed 773 tests in 183.549 seconds, including 70.315 seconds
for the published examples. This exceeded the 174.85-second limit. Two more
runs took 177.574 and 175.063 seconds. The fixture properties together took
1.207, 1.068 and 0.897 seconds respectively across the three runs. Reducing
counts could not recover the first two overruns. Retaining 200 runs per
property, the repeat at lower load passed in 148.204 seconds on `7ed5e63`.

On 28 December, removing blob validation failed both a named test and the
generated oracle comparison. Bypassing the open and closed pull request
timestamp guards separately failed the corresponding field-path tests. Sharing
a single-row selector and grouping lifecycle cases saved two net lines. Weave
retained the ownership checks alongside the new cases. The composition layer
passed 774 tests in 146.856 seconds.

The total is 5,597 net code lines in 62 files. This leaves three lines and six
files under the revised ceiling. Configuration uses 82 net lines in seven
files, and documentation uses 478 net lines in 12 files. The largest changed
code file is 362 lines.

The two kernel headers added 15 net code lines to explain the proof links. The
guide identifies the generated ancestors in three further lines. Fresh
generation reproduced both ancestors byte for byte without manual edits.

The formal review added 14 net guide lines for staging the reviewed proof
companions before drift checks. Reusing the seeded branch in the malformed
lookup test cost no extra lines. The old test passed a double-stripping
mutation. The strengthened test caught HTTP 200 instead of 404.

The two replay conflicts in the progress log kept completed results once. For
the five overlapping guides and indexes, comparison confirmed that the earlier
layers contained the fuller documentation. No lockfile conflicted. All four
mutations failed again after the proof header additions.

The final replay kept the seeded ref test and its measured class counts from
the first layer. Each of seven classes contributed 40 of 280 cases (14.3%).
Grouping the assertions reduced the test count by six without dropping cases.
The other four seeded suites matched the second layer, which passed 619 tests.
Keeping those tests with their implementations avoided duplicate coverage. The
proof decision records the new evidence in a dated addendum.

The subsequent review repairs reused the ref lookup helper for pull request
relations and the commit schema to reject an invalid derived identity before
advancing the branch state. Both null GraphQL links, the missed rollback, a
null-prototype thenable and a cross-realm promise reproduced before repair. The
native promise handler keeps the planner import boundary intact. The
regressions extend existing suites, saving files and sharing setup. All 623
tests passed on the repaired scenario layer.

### Earlier feasibility evidence

Revision 3 replaces the 0.6.18 pin after the baseline version check. The
120-second canary still needs `--slow`. Generation alone returned zero despite
the deliberately false postcondition.

The exception closed the outstanding feasibility obligations without changing
the allocator or ref grammar. A fresh two-file batch with
`lsc check --backend=dafny --slow` verified 17 ref and 6 allocator checks with
zero errors. Both records were complete and included all expected targets. The
first delivery layer ships the ref kernel. The second layer integrates the
allocator and repeats the checks against production.

[^number-review]: <https://github.com/leynos/simulacat-core/pull/163#issuecomment-7878467996>

## Superseded history

Nothing in this section is a requirement. Each entry records what an earlier
revision said and where its replacement is.

- `S1` (first draft, 2026-11-15) Seed a backing issue row, with an empty
  `pull_request` marker, for every pull request. Dropped in revision 1.
  Replaced by `C8`.
- `S2` (revision 1) "The package uses `zod` `^3.25.76`. Do not use Zod 4
  only APIs", with an axiom about Zod 3 `parse`. `main` migrated to Zod 4 in
  #141. Replaced by `C11`, `A2`, and `Settled policies` §6.
- `S3` (revision 1) Run LemmaScript `0.6.10` through
  `bunx --package lemmascript@0.6.10`, with no manifest or lockfile, and spike
  it in `EP-M0`. Replaced by `C12`, `D15`, and `Selected toolchain`. The spike
  has been run with 0.6.18 and its evidence is in `Artefacts and notes`.
- `S4` (revision 1) Ref rule "strip a leading `refs/heads/` or
  `refs/tags/` once", with `refs/heads/refs/heads/main` listed as an accepted
  regression, an error "exactly when stripping leaves an empty name", and a
  helper shared with GraphQL only. Stripping once stores a name that readers
  misread, and the REST readers were omitted. Replaced by `Settled policies` §1,
  `L1`, and `INV-1`.
- `S5` (revision 1) Login validation by the single pattern
  `^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}$`. It admits a 77-character name.
  Replaced by `Settled policies` §2 and `INV-6`.
- `S6` (revision 1) "Every input has an optional `attributes` field typed
  as the entity's schema input minus builder-owned keys", while the interface
  sketch omitted it for branches, tags, and blobs, and treated all timestamps
  as builder-owned. Replaced by `Settled policies` §4.
- `S7` (revision 1) Planners described as pure while receiving a clock and
  id sequences created by `createFixtureClock` and `createIdSequence`. Replaced
  by `D3`, `D10`, and `state.ts`.
- `S8` (revision 1) Integrity checked on the builder's input-shaped state
  (`findFixtureIntegrityViolations(state)`), with the parse treated as a
  separate success check. Replaced by `C2` and `INV-2`
  (`findStoreIntegrityViolations(tables)` on converted tables).
- `S9` (revision 1) Allocator placed in `src/fixtures/numbering.ts`, with a
  safe-integer mention in the boundary values and a proof milestone whose "red"
  step required `make prove` to fail before invariants were added. Replaced by
  `D4`, `D8`, `L2`, `L3`, `INV-3`, and the rule in `Plan of work` that a
  correct theorem may verify at once.
- `S10` (revision 1) "`initialState` is returned as a fresh, unfrozen
  object" and handles looked up "never by object identity" without stating
  whether another scenario's handle is acceptable. Replaced by
  `Settled policies` §4 and `D7`.
- `S11` (revision 1) Proof scheduled last (`EP-M5` "Proofs and the `prove`
  gate"), `make prove` defined as `lsc check --backend=dafny`, and the `prove`
  job described as not blocking. Replaced by `EP-M1`, `EP-M2`,
  `Proof acceptance`, and acceptance item 1.
- `S12` (revision 1) Budgets of 2,800 code lines, 60 configuration lines,
  and 500 documentation lines; a separate base pull request for `typos.toml`.
  Replaced by `Tolerances`; the spelling refresh is on `main`.
- `S13` (revision 1) Reference to `docs/adr-001-linting-strategy.md`.
  Replaced by `docs/adrs/adr-0001-linting-strategy.md`.

## Revision note

2026-11-15, initial draft, then revision 1 after the community-of-experts
review. See `Superseded history` for what those revisions held that has since
changed.

2026-12-20, revision 4:

- Raise the cumulative code ceiling from 4,900 lines in 60 files to 5,600
  lines in 68 files. Record measured usage, reductions, remaining capacity and
  the comparison base in the code budget exception.

2026-12-20, revision 3:

- Pin LemmaScript 0.6.23, update the Node requirement and upstream reference,
  and repeat the baseline and feasibility checks. Retain the original spike
  results as historical evidence.

2026-12-06, revision 2:

- What changed: rebased onto `main` at `18f195b` and reconciled every
  section with that tree; adopted Zod 4.6.7 throughout; settled the ref
  grammar, coordinate policy, attributes contract, and composition and failure
  semantics as explicit policies before any theorem; corrected login
  validation; made planners pure over explicit state; moved the kernels under
  `src/store/entities/`; adopted LemmaScript 0.6.18 and Dafny 4.11.0 from an
  isolated frozen workspace; defined a complete, observable proof acceptance
  command; moved proofs into the first two implementation milestones;
  re-estimated budgets; moved replaced material into `Superseded history`.
- Why: `main` had moved (Zod 4, relocated ADR, spelling refresh), and review
  found contradictions and gaps in revision 1's ref rule, login rule,
  attributes contract, planner purity, determinism evidence, and proof
  acceptance.
- Effect on remaining work: the milestones are now `EP-M0` to `EP-M6` as
  listed in `Progress`, delivered as three stacked pull requests. Four
  maintainer decisions are listed; none blocks drafting, and each has a
  recommendation.
