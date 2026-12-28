# RFC 0001: Simulation controls

## Preamble

- **RFC number:** 0001
- **Status:** Proposed
- **Created:** 2026-12-16

## Summary

Give test harnesses an optional, versioned way to change a running simulation
and inspect its effects. A retry test can arrange one refusal, run a client and
check which calls succeeded without replacing the route under test.

## Problem

A handwritten handler can return a plausible response while bypassing the actor
checks and mutations that the test should exercise. A test that counts requests
also needs to know if earlier records have been discarded.

## Current state

The [architecture](../architecture.md) describes extension points and planned
controls. [Roadmap](../roadmap.md) tasks 9.3.1 through 9.3.3 cover reset,
capture and injection. Task 9.5.2 covers permission scenarios. The default
executable starts a server without negotiating these features.

## Goals and non-goals

Support independent clients, deterministic failures and isolated runs.
Production identity verification, arbitrary code execution and a full HTTP
traffic recorder are outside scope.

## Proposed design

The packaged launcher binds a loopback port and emits a listening event. When
explicitly enabled, it includes a separate control URL. Clients read
`GET /capabilities` there to obtain a protocol major version, feature names,
limits and a generation. Unknown fields are optional. Unknown major versions
disable controls. Ordinary GitHub routes never dispatch control commands.

A harness sends a generation with each command. A stale generation returns HTTP
409 without mutation. Reset restores the validated seed, clears rules and
records, cancels delayed replies and advances the generation. An in-flight
operation must recheck its generation before committing a write.

### Recording and faults

A bounded ring records a sequence, method, route template, actor identifier,
status and optional GraphQL operation name. Variable comparison uses an
explicit allowlist of non-sensitive scalar fields. Omit credentials, raw
headers, bodies and unselected values. A page reports the oldest available
sequence and whether the requested prefix was lost.

For example, a harness can send this body to `POST /faults`.

```json
{"generation":1,"method":"GET","path":"/repos/acme/tools/issues","status":429,"times":1}
```

Validate the rule count, response size, delay and repeat limit before
registration. Reserve the oldest matching rule before awaiting any delay. A
refusal consumes its reservation and skips the domain write. A delay alone
continues to the real handler unless cancelled. Control calls never match.

### Optional installation scenarios

A seed associates synthetic installations with owners, repository selections
and permissions. Discovery and grant responses read that same state. Grants
expire against a per-server clock advanced by the harness. Changing selection
takes effect on the next request. Reset discards issued grants. A harness can
exercise renewal with one owner while another keeps working.

## Requirements

### Functional requirements

- Test one refusal followed by success, two racing callers, a reset during a
  delay, a stale cursor and independent servers with identical seeds.
- Verify missing access, expiry and renewal through ordinary API requests.
- Cover both REST and GraphQL with the same request sequence.

### Technical requirements

- Keep storage bounded and expose effective limits through discovery.
- Check redaction with synthetic sentinel values in error and success cases.
- Keep control state per instance and preserve actor checks on ordinary writes.

## Compatibility and migration

Deliver the
[packaged launcher](https://github.com/leynos/simulacat-core/issues/156) first.
Keep the current executable defaults and permissive local profile. Advertise
each control only after its contract tests pass. Publish the supported
operations in the
[capability index](https://github.com/leynos/simulacat-core/issues/157).

## Alternatives considered

### Option A. Hooks in each client

Hooks are easy to install but miss requests from other processes and can bypass
the route being verified.

### Option B. A separate control listener

An additional listener needs cleanup but lets a harness exercise an unchanged
client and keeps test operations off the ordinary API.

## Open questions

- What retention and maximum delay fit the smallest supported CI worker?
- Should a future version support multiple independent readers per cursor?

## Recommendation

Adopt option B in [steps 12.1 and 12.3](../roadmap.md). Prove reset isolation
before enabling mutable scenarios.
