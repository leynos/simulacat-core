# Architectural decision record (ADR) 002: protected request logging

## Status

Accepted on 2026-12-20. Protect comment requests by disabling raw tracing and
isolating completion observers.

## Date

2026-12-20.

## Context and problem statement

A test client can send synthetic credentials, private paths and comment bodies.
An observer needs evidence of completed writes. Upstream request tracing can
expose those values before Core dispatches the request, including when debug
namespaces were cached before the environment changed.

## Decision

Enable protected mode whenever a simulation supplies comments or a request
observer. Refuse startup when upstream HTTP tracing is active. Keep tracing
disabled until shutdown. Suppress raw request logs, store dumps and actor
diagnostics for the protected simulation. Expose only the completion sequence,
method, route template and response status.

Run the synchronous observer after response completion. Isolate exceptions
without reporting their contents because the observer can embed private data in
the error. Advance the sequence even if a callback fails. Count synchronous
failures on the listener without storing exception text or identifiers.

## Consequences

The metrics endpoint reports an aggregate failure count. Tests needing a
per-event diagnosis must catch observer errors themselves. A sequence gap can
reveal a missing event, but a final callback failure has no later event to
reveal it. The bounded log reports eviction independently. Existing simulations
without either option retain their diagnostics.
