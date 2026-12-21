/**
 * @file Explicit one-shot fault selection and consumption for comment writes.
 *
 * The write handler consumes a matching rule before yielding to the store. This
 * lets tests simulate an ambiguous response without applying the same fault to
 * a concurrent retry.
 */
import type {ParsedCommentsOptions} from './comment-options.ts';

type Fault = ParsedCommentsOptions['faults'][number];

/** Copy fault controls into listener-local mutable state.
 * @param faults Configured fault rules.
 * @returns Listener-local mutable copies.
 */
export const copyFaults = (faults: readonly Fault[]): Fault[] => faults.map((fault) => ({...fault}));

/** Find a matching remaining fault without consuming it.
 * @param faults Listener-local fault rules.
 * @param method Request method.
 * @param path Complete request path.
 * @returns First matching remaining fault.
 */
export const matchFault = (faults: readonly Fault[], method: string, path: string): Fault | undefined =>
  faults.find((fault) => fault.times > 0 && fault.method === method && fault.path === path);

/** Consume one occurrence of a selected fault.
 * @param fault Matched rule, if any.
 */
export const consumeFault = (fault: Fault | undefined): void => {
  if (fault) fault.times -= 1;
};

/** Bind selection and consumption to one listener's private fault budget.
 * @param rules Initial write failures.
 * @returns One command consuming at most one occurrence per accepted write.
 */
export function createFaultTaker(rules: readonly Fault[]) {
  const faults = copyFaults(rules);
  return (method: string, path: string) => {
    const fault = matchFault(faults, method, path);
    consumeFault(fault);
    return fault;
  };
}
