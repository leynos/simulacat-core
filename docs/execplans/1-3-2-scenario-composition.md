# Compose and exercise deterministic fixture scenarios

Status: COMPLETE

This independent delivery plan implements the approved
[fixture design](1-3-2-actor-aware-fixture-builders.md) milestones `EP-M2`,
`EP-M3` and `EP-M4` in full. Its prerequisite is the
[ref policy](1-3-2-ref-canonicalization.md). The umbrella plan retains the
cumulative ceilings, constraints, production verification and final
documentation acceptance for the complete stack.

## Outcome

Tests can construct a store without editing state tables by hand. The public
builder returns frozen seed rows and typed handles. A consumer can select a
seeded user and read the authored issue, pull request and refs through HTTP.

## Implementation and evidence

- [x] Trim owner and repository coordinates at the existing schema boundary.
  Reject duplicate keys after trimming and preserve blob paths. Validate
  scenario coordinates, attributes, lifecycle fields and earlier handles.
- [x] Use the same repository number space for issues and pull requests.
  Reject invalid stored and requested numbers before integer allocation. Verify
  explicit allocation, automatic successors and exhaustion in `L2`. Prove
  preservation of distinctness in `L3`. Keep the maintained Dafny proof,
  generated ancestor and expected targets synchronized.
- [x] Plan all eight entity kinds before committing rows. Compare parsed input
  and converted tables, run independent integrity oracles and reject all ten
  corruption classes. Exercise clock independence, frozen data, rollback,
  retained composers, input ownership and typed API constraints. Round-trip the
  actor header through the simulator parser.
- [x] Exercise authenticated and anonymous requests, numbering, branch
  agreement and shared writes in five live scenarios. Run the users-guide
  example against the installed package and migrate URL checks to resolved
  branch tips. Publish API, migration and contributor guidance.

## Reproduction

The generated suites use `propertyTestSeed` (13,101) in this layer. In the
recorded run the two integrity oracles rejected all 200 corruptions across
eleven classes. The 200 generated programs contained 2,647 calls and were also
replayed for determinism. The 500 stored-number cases split into 249 issue and
251 pull request rows. A further 500 mixed sequences exercised 965 automatic,
1,150 explicit and 851 invalid requests. The 100 generated logins split evenly
between plain and hyphenated spellings. The umbrella verification record gives
the full classification and controls.

## Validation and recovery

Run `make check-fmt`, `make test`, `make typecheck`, `make lint` and
`make prove`. The two kernels require ten ref and five allocator targets. The
false canary must fail verification. Tests cover the integer wrapper and table
projection outside the proof. See the umbrella plan for the complete `INV-1`
through `INV-9` contracts and the mutation procedure. If an acceptance check
regresses, restore the layer as a unit while retaining the independently
verified ref policy.

## Review controls

Removing blob validation failed both the single-row check and the independent
oracle comparison. The generated run included 16 unknown blob repositories.
Bypassing each pull request timestamp refinement separately failed the
corresponding open or closed case. The tests check the rejected field path as
well as the error code. Reusing the single-row selector and sharing lifecycle
cases kept the repair two net lines below the previous total.
