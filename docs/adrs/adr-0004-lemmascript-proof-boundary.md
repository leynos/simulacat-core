# Architectural decision record (ADR) 004: LemmaScript proof boundary

## Status

Accepted on 20 December 2026 for roadmap task 1.3.2. Use pinned LemmaScript and
Dafny to verify the production ref and numbering kernels.

## Date

2026-12-20.

## Context and problem statement

Fixture construction depends on a few pure rules whose errors can make seeded
state internally inconsistent. Tests alone sample inputs and cannot establish
the general properties required for ref canonicalization and issue-number
allocation. The repository needs a reproducible proof path and a clear account
of what those proofs establish.

## Decision drivers

- Keep proven functions in production TypeScript, with specifications beside
  their implementations.
- Tie proof obligations to named runtime functions and preserve them through
  generated Dafny files.
- Make incomplete verification fail the same acceptance command used locally
  and in Continuous Integration (CI).
- State the assumptions and trusted components explicitly.

## Decision outcome

Use Dafny 4.11.0 on the host and install LemmaScript 0.6.23 in the isolated,
frozen workspace under `tools/prove/`. Keep the root dependency manifests
unchanged. The tool workspace is installed with
`bun install --frozen-lockfile --ignore-scripts`. LemmaScript runs under its
Node requirement, `20 || >=22`.

The two planned TypeScript kernels are `normalizeRefName` in
`src/store/entities/ref-name.ts` and `allocateNumber` in
`src/store/entities/numbering.ts`. Their contracts cover canonical ref names,
lookup agreement, exact allocation, exhaustion, and preservation of distinct
numbers. Dafny lemmas state the supporting identity and preservation laws.
Expected targets are listed in `proofs/expected-targets.json`.

`make prove` is the acceptance command. It checks exact tool versions, runs a
deliberately false postcondition with `--slow`, verifies all manifest targets
with `--slow`, rejects proof drift and recovery files, checks additions for
forbidden constructs, and reconciles the current run records against the
expected targets. A zero exit from generation alone is insufficient: the
120-second false-postcondition canary returned zero without `--slow`, while the
slow run reached Dafny and failed the expected postcondition.

Four mutation controls exercise the intended proof obligations on scratch
copies through `lsc regen`: return `max + 2`, initialize the running maximum to
1, remove the empty-name check, and remove the nested-namespace check. Each
must fail its corresponding range, loop-invariant, non-emptiness, or
canonical-prefix obligation.

## Trust boundary

The proofs cover only the supported LemmaScript subset translated by the pinned
version. LemmaScript's translation, Dafny, and Z3 remain trusted. Runtime
schema validation before the ref kernel and the numeric guard for allocator
inputs are checked by ordinary tests and are outside the kernel proofs. Proofs
do not establish the correctness of Zod, REST or GraphQL adapters, or the
simulator lifecycle.

No proof addition may use `assume`, `{:axiom}`, `{:verify false}`, or a
bodyless lemma or function. Existing contracts and targets remain required when
resolving a proof failure.

## Consequences

Proofs are reproducible and fail closed when a target is skipped, times out, or
disappears. The isolated lockfile and exact pins require deliberate updates.
LemmaScript 0.6.23 and Dafny 4.11.0 passed the false-postcondition canary.
Feasibility checks verified the general ref laws and allocator contracts;
concrete ref witnesses and the allocator proof required additional focused
work, recorded in the ExecPlan. CI acceptance requires a green `prove` job on
the final candidate.

## References

- [ExecPlan 1.3.2](../execplans/1-3-2-actor-aware-fixture-builders.md)
- [LemmaScript 0.6.23 specification](https://github.com/midspiral/LemmaScript/tree/9ca0e126d1c8ddbfdf7bae574c487de4df13c05f)

## Addendum of 20 December 2026

Short and qualified branch or tag names now resolve to the same store key.
Repository, branch and blob schemas trim owner and repository coordinates
before key construction. Duplicate keys fail conversion. This preserves
agreement between seed rows and lookups. Blob paths keep their spelling.

The production proofs verified 17 ref and eight allocator declarations. Both
Dafny audits returned zero findings.
