# Migration guide: v0.6.4 to v0.6.5

## Who should read this

Read this guide when seeding refs, repositories, branches or blobs by hand. The
unreleased 0.6.5 changes align store keys across seed parsing and lookup. See
[ADR 0004](adrs/adr-0004-lemmascript-proof-boundary.md) for the rationale.

## Impact at a glance

| Priority | Area             | What to do                                                            |
| -------- | ---------------- | --------------------------------------------------------------------- |
| Required | Ref keys         | Remove malformed prefixes and short-name collisions.                  |
| Required | Coordinates      | Trim owner, repository and branch names and check for duplicate keys. |
| Optional | Scenario builder | Compose related rows with handles and shared numbering.               |

## 1. Check seeded refs

A fully qualified branch or tag now resolves under its short name. If a branch
and tag share the same short key, rename one and update its readers. Remove
empty suffixes, nested prefixes and incomplete namespace names. REST reads a
leading `heads/` or `tags/` as a namespace. To request a branch named
`tags/v1`, use `git/ref/heads/tags/v1` instead of `git/ref/tags/v1`. See
[Migrating seeded refs](users-guide.md#migrating-seeded-refs).

Before:

```text
refs/heads/refs/heads/main
```

After:

```text
refs/heads/main
```

## 2. Check for duplicate coordinates

Owner and repository coordinates on repository, branch and blob rows and branch
names lose surrounding whitespace. Merge rows that now have the same key or
give each a distinct name. Keep the matching coordinates on dependent rows.
Leave blob paths unchanged. GraphQL tries the exact `default_branch` value
first for `defaultBranchRef`. Only on a miss does it try a different, trimmed
key. Remove accidental padding explicitly if both keys exist.

Before:

```text
{"owner":" acme ","repo":" widgets ","name":" main "}
```

After:

```text
{"owner":"acme","repo":"widgets","name":"main"}
```

## What does not need to change

Existing individual builders retain their signatures. Adopting
[scenario composition](users-guide.md#composing-actor-aware-fixture-scenarios)
is optional. The installed example uses `buildFixtureScenario` and
`actorHeaders`. Use `anonymousFixtureActor` for anonymous requests and
`scenarioBranchSha` to resolve a tip. Issues and pull requests in a scenario
share one number sequence per repository. Explicit numbers must be free.
Automatic allocation advances past the largest used number.

## Migration checklist

- [ ] Remove malformed refs and resolve short-name collisions.
- [ ] Check trimmed coordinates for duplicates and update dependent rows.
- [ ] Run the existing seed and lookup tests.

## Common errors and fixes

- `Invalid ref name: nested-namespace` means a prefix was applied twice.
  Keep a single prefix.
- `Duplicate key "acme/widgets" for objects at indices 0 and 1` means two
  repository rows resolved to the same key. Remove or rename one.
- `FixtureScenarioError` with code `invalid-number` and message `in-use`
  means the requested number belongs to an issue or pull request. Omit the
  number or choose an unused positive integer up to 2,147,483,647.
