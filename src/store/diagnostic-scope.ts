/** @file Limit actor debug output to requests outside protected simulations. */
import {AsyncLocalStorage} from 'node:async_hooks';

const protectedRequest = new AsyncLocalStorage<boolean>();

/** Run downstream middleware without exposing actor labels in debug logs.
 * @param proceed Continue processing this request and its asynchronous work.
 */
export function withoutActorDebug(proceed: () => void) {
  protectedRequest.run(true, proceed);
}

/** Check the current request without changing concurrent servers' settings.
 * @returns Whether actor labels may be logged.
 */
export function allowsActorDebug() {
  return !protectedRequest.getStore();
}
