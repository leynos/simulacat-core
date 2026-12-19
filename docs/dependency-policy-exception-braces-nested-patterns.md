# Dependency policy exception: `braces` nested patterns (GHSA-vfj7-8cjw-p6xm)

The repository's audit gate (`bun run audit`, which wraps `bun audit` through
`scripts/run-audit.mjs`) fails the build for any advisory that
`security/audit-exceptions.json` does not cover. This document records a
**time-bound exception** for one advisory that has no patched release.

GitHub withdrew the advisory on 23 October 2026 after concluding that the
reported issue was impractical to exploit. The audit on 19 December omitted it.
The project retained the exception for a final 30-day review period. Remove it
by 18 January 2027 even if the package version stays unchanged.

## Advisory

| Field            | Value                                                                    |
| ---------------- | ------------------------------------------------------------------------ |
| Identifier       | [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) |
| Package          | `braces`                                                                 |
| Resolved version | 3.0.3                                                                    |
| Severity         | High                                                                     |
| Class            | Denial of service by stack exhaustion on deeply nested brace patterns    |
| Affected range   | `<=3.0.3`                                                                |
| Fixed in         | No release                                                               |

Table 1: advisory covered by this exception.

## Dependency paths

`braces` 3.0.3 is the newest release on the registry, and the original report
covered it, so no upgrade or override reaches a patched version. Three
dependency chains lead to it, each through `micromatch`: the GraphQL code
generator, the Markdown linter and the foundation simulator's proxy. Replacing
those glob stacks is out of scope for an audit fix.

## Exposure

The chains differ, so each is stated on its own terms.

- **The code generator path.** `@graphql-codegen/cli` is a `devDependency`. It
  runs only for `bun run generate`, expanding the glob patterns in this
  repository's own `codegen.ts`. Those patterns come from the repository, not
  from runtime input.
- **The Markdown linter path.** `markdownlint-cli2` is a `devDependency`
  that expands the globs in the repository's own lint configuration.
- **The simulator path.** `@simulacrum/foundation-simulator` depends on
  `http-proxy-middleware`, which depends on `micromatch`, which depends on
  `braces`. The simulator is a production dependency, and `src/index.ts`,
  `src/extend-api.ts` and `src/store/early-entity-selectors.ts` use it.
  `http-proxy-middleware` reaches `micromatch` only inside its path filter
  (`dist/path-filter.js`), which runs only when a glob `pathFilter` option is
  configured, and then the configured glob is the pattern while the request
  path is only the string matched. The simulator's proxy middleware
  (`dist/middleware/proxy.mjs`) calls `createProxyMiddleware` with a `target`
  and no `pathFilter`. No brace pattern is therefore ever matched on the
  runtime path, attacker-controlled or not.

A pull request can change `codegen.ts` or the lint configuration and make its
own CI run exhaust the stack, but that is a self-inflicted failure in a change
under review, which the reviewer would see, rather than a production risk. If a
future simulator release configures a `pathFilter`, this exception no longer
holds and must be reviewed.

## Review trigger

The ledger entry `BRACES_NESTED_PATTERN_DOS_2026_10` in
`security/audit-exceptions.json` expires on 2027-01-18, and
`scripts/run-audit.mjs` fails the gate from 19 January 2027 (an entry covers
the whole of its stated day), whether or not the advisory is still reported.
Remove the entry sooner if either condition holds:

- a patched `braces` release exists and the lockfile resolves it, or
- `micromatch` no longer depends on `braces` 3.

Retire this document with the ledger entry.

The same advisory is recorded for corbusier (corbusier #225), wildside
(wildside #529) and digitalpuddle.
