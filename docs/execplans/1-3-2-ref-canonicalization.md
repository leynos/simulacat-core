# Canonicalize seeded refs and verify lookup agreement

Status: COMPLETE

This is the first independent delivery plan for the approved
[actor-aware fixture work](1-3-2-actor-aware-fixture-builders.md). It
incorporates the approved baseline and `EP-M1` in full. The umbrella plan
retains all constraints, cumulative budgets and the final task acceptance
check. This layer can ship independently of the composer and allocator.

## Outcome and verification

Accept short branch and tag names and full refs without changing their identity
on a second parse. Preserve other namespaces. Reject missing names, reserved
forms and nested namespaces. Keep the existing shared short-name key. Both REST
readers and GraphQL must find the same seeded commit for unambiguous spellings.
Bare `heads/main` can mean `main` in REST and literal `heads/main` in GraphQL.
Use `refs/heads/main` or `refs/heads/heads/main` respectively. The same
ambiguity applies to `tags/`. Preserve the individual builder signatures.

- [x] Reproduce the full-name lookup defect. Route schema normalization and
  lookup through the pure functions in `src/store/entities/ref-name.ts`.
  Exercise short, full, tag, other, nested, reserved and Unicode classes, key
  collisions, parse stability and live REST and GraphQL responses.
- [x] Pin LemmaScript 0.6.23 outside the root dependencies. Maintain the
  Dafny companion and its generated ancestor. Prove all of `L1`, including
  identity, idempotence, lookup agreement and concrete witnesses. Verify all
  ten targets in the ref inventory. The proof covers translated string policy.
  HTTP parsing and Zod behaviour require separate runtime tests.
- [x] Check the false canary with slow verification and reject missing,
  timed-out or partial results. Confirm both ref mutations fail. See the
  umbrella plan's feasibility record and
  [ADR 0004](../adrs/adr-0004-lemmascript-proof-boundary.md).
- [x] Document the migration and proof workflow. Keep the proof gate in CI.

On 20 December 2026 the delivery review moved the shared seed into this layer.
The seven generators each completed 40 cases with seed 13,101. The test counts
completed runs and requires each class to exceed 10% of the measured total.
Each contributed 40 of 280 runs (14.3%).

## Decision and recovery

The REST spelling helper translates a string such as `heads/main` without
reading an HTTP request. Keeping it beside the canonicalizer lets Dafny prove
lookup agreement on the function the reader calls. HTTP extraction and response
handling remain in the adapter.

Reproduce with `make check-fmt`, `make test`, `make typecheck`, `make lint` and
`make prove`. The latter must verify 17 declarations with no audit findings. If
agreement or proof acceptance regresses, restore the schema, readers, kernel
and companions together. Do not retain a partial migration. The remaining plans
own composition and cumulative verification.
