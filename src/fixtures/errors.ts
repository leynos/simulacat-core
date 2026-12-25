/** @file Exposes structured failures for fixture composition and validation. */
import {z} from 'zod';

/** Structured diagnostic for one invalid input or relationship. */
export type FixtureViolation = Readonly<{
  /** Stable classification of this violation. */
  code:
    | 'unknown-reference'
    | 'duplicate'
    | 'invalid-number'
    | 'invalid-relation'
    | 'invalid-input'
    | 'schema'
    | 'composition';
  /** Affected operation or entity. */
  entity: string;
  /** Human-readable diagnostic. */
  message: string;
  /** Path of the rejected input, when available. */
  path?: readonly PropertyKey[] | undefined;
}>;

/** Reports the first failure and retains the complete set of diagnostics. */
export class FixtureScenarioError extends Error {
  /** Category of the first validation failure. */
  readonly code: FixtureViolation['code'];
  /** Composer operation or affected entity. */
  readonly entity: string;
  /** All diagnostics in validation order. */
  readonly violations: readonly FixtureViolation[];

  constructor(first: FixtureViolation, others: readonly FixtureViolation[] = [], options?: ErrorOptions) {
    super(first.message, options);
    this.name = 'FixtureScenarioError';
    this.code = first.code;
    this.entity = first.entity;
    this.violations = Object.freeze([first, ...others]);
  }
}

/**
 * Preserves each rejected input path and the original Zod error.
 *
 * @param failure Schema failure and the entity under construction.
 * @returns A scenario error suitable for throwing at the composer boundary.
 */
export function schemaFailure(failure: {
  entity: string;
  code: 'schema' | 'invalid-input' | 'invalid-number';
  error: z.ZodError;
}): FixtureScenarioError {
  const {entity, code, error} = failure;
  const [first, ...others] = error.issues.map(({path, message}) => ({entity, code, path, message}));
  const message = z.prettifyError(error);
  return new FixtureScenarioError({entity, code, path: first?.path, message}, others, {cause: error});
}
