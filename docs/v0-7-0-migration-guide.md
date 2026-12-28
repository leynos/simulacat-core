# Migration guide: v0.6.4 to v0.7.0

## Who should read this

This guide covers the planned minor release for teams testing GitHub issue
comments, pull request review replies, and repository activity over GraphQL.
Existing simulations need no changes. The new features are opt-in. There are no
breaking changes to existing calls.

## Impact at a glance

| Obligation        | Change                                                              |
| ----------------- | ------------------------------------------------------------------- |
| Review if enabled | Disable upstream HTTP tracing before using protected simulations.   |
| Optional          | Supply `comments` to seed conversations or simulate failed writes.  |
| Optional          | Supply `onRequest` to collect redacted response events.             |
| Optional          | Query issue, pull request, and reachable commit history in GraphQL. |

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

## 5. Read repository activity

GraphQL repository reads now expose issue and pull request connections with
`databaseId`, labels, and authors. Seed an author in `initialState.users` to
resolve its full profile; an unseeded author is `null`. Existing REST integer
IDs remain accepted. A GraphQL `databaseId` beyond signed 32-bit `Int` returns
`null` with a coercion error; choose in-range IDs for GraphQL reads. Use valid
timestamps for incremental imports. A commit target's `history` walks reachable
parents and filters inclusive `since` and `until` bounds or an exact file or
directory `path` before pagination. Use `orderBy: UPDATED_AT` on issue or pull
request connections to sort before Relay slicing. Invalid time bounds return an
error. See the
[repository activity guide](users-guide.md#read-repository-activity-over-graphql).

## What does not need to change

Callers that omit both options retain existing logging and routing behaviour.
Repository-only action builders still accept the original table inputs.

## Migration checklist

- [ ] Check tracing settings when enabling either option.
- [ ] Confirm that any seeded author and token mapping names an existing user.
- [ ] Verify stored replies independently after a simulated failed response.
- [ ] Seed matching users and valid IDs and timestamps for activity reads.

## Common errors and fixes

| Diagnostic                                                            | Fix                                                                                    |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `Disable HTTP request tracing before starting a protected simulation` | Disable the relevant debug namespaces and restart the process to clear cached loggers. |
| `Unknown Bearer user`                                                 | Seed the mapped login in `initialState.users`.                                         |
| `Unknown review root`                                                 | Reference a top-level comment on the same pull request.                                |
