# Migration guide: v0.6.4 to v0.7.0

## Who should read this

This guide covers the planned minor release for teams testing GitHub issue
comments or pull request review replies. Comment simulation is opt-in. Seeded
Git ref keys change even when comment simulation is disabled.

## Migrate seeded refs

Replace full branch and tag keys such as `refs/heads/main` and `refs/tags/v1`
with `main` and `v1` in store lookups. Keep the full wire ref. Remove empty
names, incomplete reserved prefixes and nested namespaces. Give branches and
tags distinct short names within each repository. Use full refs for ambiguous
REST and GraphQL lookups. See the
[seeded ref rules](users-guide.md#migrating-seeded-refs).

## Impact at a glance

| Obligation        | Change                                                             |
| ----------------- | ------------------------------------------------------------------ |
| Required for refs | Migrate seeded ref keys and remove branch and tag collisions.      |
| Review if enabled | Disable upstream HTTP tracing before using protected simulations.  |
| Optional          | Supply `comments` to seed conversations or simulate failed writes. |
| Optional          | Supply `onRequest` to collect redacted response events.            |

## 1. Check tracing settings

When adopting either option, check the process that starts the server. Turn off
router, request parser and final handler tracing before importing Core. Keep it
disabled until the server closes. Protected simulations suppress raw foundation
request logs, store action dumps and actor debug output.

## 2. Adopt comment fixtures

Follow the
[worked example](users-guide.md#simulate-issue-comments-and-review-replies) to
seed a user, a pull request and its review thread. Pass `comments` alongside
`initialState`. Use synthetic tokens only. An explicit actor header takes
precedence over a token mapping.

## 3. Collect request observations

Pass the callback from `createRequestLog()` as `onRequest`. Check the snapshot's
`lost` flag before asserting an exact request count. Individual events contain
the sequence, method, route template and response status. Requests to
`/graphql` carry the `/graphql` route label without query details; other
unrecognized paths retain the `/unmapped` label. GraphQL responses accept both
`application/vnd.github+json` and `application/vnd.github.v3+json`.

## 4. Check lower-level integrations

Existing positional calls still work. For custom integrations, the third
argument of `extendStore` accepts issue and review comment seeds. The third and
fourth arguments of `extendRouter` accept validated comment settings and a
completion observer respectively. `requestActorMiddleware` accepts an optional
Bearer resolver, listener telemetry and a parse observer. Actor metrics now
belong to each listener. Read its `/metrics` endpoint instead of inspecting
standalone helper counters for HTTP activity. Use the same seeded identities in
each layer. Prefer `simulation` to coordinate these settings and activate
protected logging.

## What does not need to change

Callers that omit both options retain existing logging and routing behaviour.
Repository-only action builders still accept the original table inputs.

## Migration checklist

- [ ] Replace full ref keys, remove invalid names and check for collisions.
- [ ] Check tracing settings when enabling either option.
- [ ] Confirm that any seeded author and token mapping names an existing user.
- [ ] Verify stored replies independently after a simulated failed response.

## Common errors and fixes

| Diagnostic                                                            | Fix                                                                                    |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `Disable HTTP request tracing before starting a protected simulation` | Disable the relevant debug namespaces and restart the process to clear cached loggers. |
| `Unknown Bearer user`                                                 | Seed the mapped login in `initialState.users`.                                         |
| `Unknown review root`                                                 | Reference a top-level comment on the same pull request.                                |
