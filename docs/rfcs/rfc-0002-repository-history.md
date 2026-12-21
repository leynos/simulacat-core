# RFC 0002: Repository history

## Preamble

- **RFC number:** 0002
- **Status:** Proposed
- **Created:** 2026-12-16

## Summary

Let a release checker and an issue client use the same repository while a
branch advances. Preserve access to previously published files.

## Problem

A separate history server can disagree with the branch, pull request and
release information returned by the primary simulator. That makes it hard to
test a workflow spanning several API calls.

## Current state

[Tasks 2.1.1, 2.1.2 and 5.3.2](../roadmap.md) cover refs, trees and release
lookup. [PR 155](https://github.com/leynos/simulacat-core/pull/155) proposes an
isolated linear replay fixture. It provides useful contract examples for the
shared implementation.

## Goals and non-goals

Support seeded files, branch updates, release publication and push polling
under a single repository identity. Git transport, merging and arbitrary
revision expressions are outside the first version.

## Proposed design

Index repositories by owner and name. A commit stores its identifier, parent
and an immutable path-to-blob map. The seed identifies the default branch.
Reject duplicate commit identifiers, conflicting blob contents, dangling
parents and duplicate tags before making a seed visible. Keep staged commits
private until publication.

Resolve HEAD, qualified branch refs, tags and commit identifiers against one
published snapshot per query. Resolve the part after the first colon as a path
within that commit. Unknown objects return the existing missing-object result.
Use UTF-8 byte lengths. Keep a release's target fixed and order releases by
publication sequence.

A push through [simulation controls](rfc-0001-simulation-controls.md) supplies
the repository, ref, expected old revision and staged target. Validate them
before using the shared write action to advance the ref and append one event.
Reject a stale expected revision with HTTP 409. Readers observe either the old
pair or the new pair. A release action resolves an existing published commit
and records the tag without moving the branch.

Return newest pushes first. Include the qualified ref and old and new commit
identifiers. Scope validators to the repository, generation and visible page.
Return HTTP 304 with no body for an unchanged page. A reset invalidates the
previous generation's validators. Reuse task 9.5.1 for pagination.

## Requirements

### Functional requirements

- Publish version one of a library on `trunk`, tag it, then delete its
  version file in a push. The tag still serves the old file.
- Verify a second owner with the same repository name sees no change.
- Check a concurrent stale push leaves both the feed and the ref unchanged.

### Technical requirements

- Share repository identity and actor selection across REST and GraphQL.
- Bound staged history and file sizes at seed validation. Reject excess data
  before accepting any partial state.
- Run a mixed scenario with issue reads, conditional polling and a release
  lookup on one server.

## Compatibility and migration

Keep existing seeds valid without history. Run the linear replay examples
against the shared store before moving any published launcher. If the
standalone fixture ships, preserve its documented command during migration.

## Alternatives considered

### Option A. Independent history service

This is small and convenient for file-only tests. It duplicates repository
identity and cannot guarantee consistent mixed workflows.

### Option B. Shared repository actions

Shared actions cost more to integrate but give every client the same revision
and allow existing scenario builders to supply the other entities.

## Open questions

- Should the first release allow several writable branches per repository?
- What limit should apply to retained events independently of commit count?

## Recommendation

Adopt option B in [step 12.2](../roadmap.md). Verify immutable reads first,
then introduce pushes and releases as independently advertised operations.
