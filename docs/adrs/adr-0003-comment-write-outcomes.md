# Architectural decision record (ADR) 003: comment write outcomes

## Status

Accepted on 2026-12-21. Confirm the command and stored row before reporting
creation. Distinguish conflicts from unconfirmed writes.

## Date

2026-12-21.

## Context and problem statement

StarFX dispatch can complete when a comment action refuses a duplicate. A
direct writer can claim a reserved identifier with identical content before the
HTTP command runs. Looking up the identifier or comparing the submitted fields
would then credit the wrong command with creating the row.

## Decision

Require both a successful command result and a fresh read identifying the same
stored row before reporting HTTP 201. StarFX dispatch does not return the thunk
result. The dispatch adapter therefore attaches a typed, non-enumerable result
slot to the original action envelope. Each dispatch owns its slot. The command
payload contains only data.

Return HTTP 409 when a competing write claims the identifier, even if the
content matches. Return HTTP 500 for a missing result (`unset-result`) or
unconfirmed storage (`write-failure`). Keep the distinction internal and omit
the submitted content from the error response. A configured after-write fault
can still replace a confirmed success with an ambiguous error response.

## Consequences

The duplicate check assumes one StarFX task owns the check and update within a
listener. It provides no cross-process uniqueness guarantee. Losing the action
envelope causes a conservative failure. Clients can read the discussion before
deciding whether to retry. The completion and collision tests in
`tests/comment-completion.test.ts` exercise this contract.
