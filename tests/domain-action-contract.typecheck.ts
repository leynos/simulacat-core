/**
 * @file Compile-time regression checks for repository-only action builders.
 *
 * TypeScript checks that buildDomainActions still accepts legacy callers while
 * the full store also exposes createComment. Run the type check to detect
 * changes to either contract.
 */
import {buildDomainActions, type DomainActionArgs} from '../src/store/actions/index.ts';
import type {GitHubActions} from '../src/store/index.ts';

type Equal<Left, Right> = (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2 ? true : false;
type Expect<Value extends true> = Value;

/** Check the old repository-only argument shape without executing an action. */
function checkActionSignatures(legacy: DomainActionArgs): void {
  const legacyOnly = {
    thunks: legacy.thunks,
    schema: {
      update: legacy.schema.update,
      repositories: legacy.schema.repositories
    }
  };
  const legacyActions = buildDomainActions(legacyOnly);
  type LegacyKeys = Expect<Equal<keyof typeof legacyActions, 'updateRepository'>>;
  type StoreKeys = Expect<'createComment' extends keyof GitHubActions ? true : false>;
  const assertions: [LegacyKeys, StoreKeys] = [true, true];
  void assertions;
}
void checkActionSignatures;
