/** @file Enforces the verified allocator's integer domain on both fixture tables. */
import {z} from 'zod';
import {
  allocateNumber as allocateInteger,
  MAX_ISSUE_NUMBER,
  type NumberRequest,
  type NumberResult
} from '../store/entities/numbering.ts';

type Repository = Readonly<{owner: string; repo: string}>;
type Numbered = Repository & {readonly number: number};
type Allocation = {
  repository: Repository;
  tables: {issues: readonly Numbered[]; pullRequests: readonly Numbered[]};
  requested?: number | undefined;
};

/** Defines the shared integer domain for allocation and integrity checks. */
export const validNumber = z.int().min(1).max(MAX_ISSUE_NUMBER);
const invalid = {tag: 'error', code: 'invalid-number'} as const;

/**
 * Validates all numbers in one repository before invoking the proven kernel.
 *
 * @param allocation Target coordinates, input rows and optional explicit number.
 * @returns The allocated number or a typed rejection without consuming a number.
 * @example allocateRepositoryNumber({repository, tables}) // first free number above the maximum
 */
export function allocateRepositoryNumber(allocation: Allocation) {
  const {repository, tables, requested} = allocation;
  const used = [...tables.issues, ...tables.pullRequests].flatMap(({owner, repo, number}) =>
    matches(repository, {owner, repo}) ? [number] : []
  );
  if (!z.array(validNumber).safeParse(used).success) return {...invalid, reason: 'invalid stored number'};
  if (requested !== undefined && !validNumber.safeParse(requested).success) {
    return {...invalid, reason: 'invalid requested number'};
  }
  const result = allocateInteger(used, requested === undefined ? {tag: 'auto'} : {tag: 'explicit', value: requested});
  return result.tag === 'ok' ? result : {...invalid, reason: result.reason};
}

/** Compares both components so repositories with equal names remain independent. */
function matches(left: Repository, right: Repository) {
  return left.owner.trim() === right.owner.trim() && left.repo.trim() === right.repo.trim();
}

/**
 * Checks the public JavaScript inputs before applying the verified integer policy.
 * @param used Numbers already allocated in this repository.
 * @param request Automatic allocation or an explicit number.
 * @returns A free number or a rejection, including out-of-range for invalid integers.
 * @example allocateNumber([], {tag:'auto'}) // {tag:'ok',value:1}
 */
export function allocateNumber(used: number[], request: NumberRequest): NumberResult {
  const invalidRequest = request.tag === 'explicit' && !validNumber.safeParse(request.value).success;
  if (invalidRequest || !z.array(validNumber).safeParse(used).success) return {tag: 'error', reason: 'out-of-range'};
  return allocateInteger(used, request);
}
