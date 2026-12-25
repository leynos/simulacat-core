/**
 * @file Allocates issue and pull request numbers over validated integers.
 *
 * The planners in src/fixtures/plan-collaboration.ts share a sequence through
 * src/fixtures/numbering.ts, which validates and projects both tables.
 * LemmaScript translates the contracts below. Run `make prove` to check
 * freshness and distinctness in proofs/src/store/entities/numbering.dfy.
 */
export const MAX_ISSUE_NUMBER = 2_147_483_647;

/** Automatic allocation or an explicit repository-local number. */
export type NumberRequest =
  | {
      /** Discriminant for this variant. */
      tag: 'auto';
    }
  | {
      /** Discriminant for this variant. */
      tag: 'explicit';
      /** Repository-local issue or pull request number. */
      value: number;
    };

/** A free number or the reason allocation failed. */
export type NumberResult =
  | {
      /** Discriminant for this variant. */
      tag: 'ok';
      /** Repository-local issue or pull request number. */
      value: number;
    }
  | {
      /** Discriminant for this variant. */
      tag: 'error';
      /** Reason the operation failed. */
      reason: 'out-of-range' | 'in-use' | 'exhausted';
    };

/** Checks explicit requests without scanning for a maximum. */
function allocateExplicit(used: number[], value: number): NumberResult {
  //@ verify
  //@ ensures (value < 1 || value > 2147483647) ==> \result.tag === 'error' && \result.reason === 'out-of-range'
  //@ ensures value >= 1 && value <= 2147483647 && used.includes(value) ==> \result.tag === 'error' && \result.reason === 'in-use'
  //@ ensures value >= 1 && value <= 2147483647 && !used.includes(value) ==> \result.tag === 'ok' && \result.value === value
  if (value < 1 || value > MAX_ISSUE_NUMBER) return {tag: 'error', reason: 'out-of-range'};
  if (used.includes(value)) return {tag: 'error', reason: 'in-use'};
  return {tag: 'ok', value};
}

/**
 * Allocates one number without changing the existing sequence.
 *
 * @param used Positive integers within the GraphQL Int range.
 * @param request Automatic allocation or an explicit integer.
 * @returns A free number or a reason for rejection.
 * @example allocateNumber([1, 3], {tag: 'auto'}) // {tag: 'ok', value: 4}
 */
export function allocateNumber(used: number[], request: NumberRequest): NumberResult {
  //@ verify
  //@ requires forall(n: int, n in used ==> n >= 1 && n <= 2147483647)
  //@ ensures \result.tag === 'ok' ==> \result.value >= 1 && \result.value <= 2147483647
  //@ ensures \result.tag === 'ok' ==> !used.includes(\result.value)
  //@ ensures request.tag === 'explicit' && (request.value < 1 || request.value > 2147483647) ==> \result.tag === 'error' && \result.reason === 'out-of-range'
  //@ ensures request.tag === 'explicit' && request.value >= 1 && request.value <= 2147483647 && used.includes(request.value) ==> \result.tag === 'error' && \result.reason === 'in-use'
  //@ ensures request.tag === 'explicit' && request.value >= 1 && request.value <= 2147483647 && !used.includes(request.value) ==> \result.tag === 'ok' && \result.value === request.value
  //@ ensures request.tag === 'auto' && used.length === 0 ==> \result.tag === 'ok' && \result.value === 1
  //@ ensures request.tag === 'auto' && used.length > 0 && used.includes(2147483647) ==> \result.tag === 'error' && \result.reason === 'exhausted'
  //@ ensures request.tag === 'auto' && used.length > 0 && !used.includes(2147483647) && \result.tag === 'ok' ==> exists(n: int, n in used && \result.value === n + 1) && forall(n: int, n in used ==> \result.value > n)
  //@ ensures request.tag === 'auto' && !used.includes(2147483647) ==> \result.tag === 'ok'
  if (request.tag === 'explicit') {
    return allocateExplicit(used, request.value);
  }

  let max = 0;
  for (const number of used) {
    if (number > max) {
      max = number;
    }
  }

  if (max >= MAX_ISSUE_NUMBER) {
    return {tag: 'error', reason: 'exhausted'};
  }
  return {tag: 'ok', value: max + 1};
}
