/** @file Shared store action adapters for domain write behaviour. */
import {
  each,
  select,
  spawn,
  useActions,
  type Action,
  type AnyState,
  type Operation,
  type StoreUpdater,
  type Supervisor,
  type TableOutput,
  type createThunks
} from 'starfx';
import type {GitHubRepository} from '../entities.ts';
import {repositoryStoreKey} from '../keys.ts';
import type {Comment} from '../comments.ts';
import {createCommentAction} from './comment.ts';
import {decodeUpdateRepositoryCommand} from './repository-command.ts';
import {applyRepositoryUpdate, type UpdateRepositoryCommand} from './repository.ts';

type StoreThunks = ReturnType<typeof createThunks>;
type SchemaUpdate<State extends AnyState> = (
  updater: StoreUpdater<State> | StoreUpdater<State>[]
) => Operation<unknown>;

type EntityTable<Entity extends AnyState, State extends AnyState> = Pick<
  TableOutput<Entity, State>,
  'add' | 'selectById'
>;

type EntityUpdateThunkArgs<Command, Entity extends AnyState, State extends AnyState> = {
  name: string;
  thunks: StoreThunks;
  update: SchemaUpdate<State>;
  table: EntityTable<Entity, State>;
  keyOf: (command: Command) => string;
  decode: (command: Command) => Command;
  reduce: (current: Entity, command: Command) => Entity;
};

type EntityUpdateAction<Command> = Action & {
  payload: {
    options: Command;
  };
};

type EntityUpdateOperation = Parameters<Supervisor>[1];

/** Removes completed actions while preserving a failed action and its successors. */
const cleanUpEntityUpdateQueue = (queues: Map<string, Action[]>, id: string, queue: Action[], completed: number) => {
  if (completed === queue.length) {
    queues.delete(id);
  } else if (completed > 0) {
    queue.splice(0, completed);
  }
};

/**
 * Drains one entity's queued updates in first-in-first-out order.
 *
 * @param queues Per-entity action queues maintained by the supervisor.
 * @param id Entity key whose queue should drain.
 * @param operation StarFX operation that applies one queued action.
 * @returns An operation that drains queued actions and removes an empty queue.
 *
 * If an operation fails, successfully processed actions are removed while the
 * failing action and later actions remain queued for the next dispatch. The
 * failure still propagates to the caller.
 */
export const processEntityUpdateQueue = (
  queues: Map<string, Action[]>,
  id: string,
  operation: EntityUpdateOperation
): (() => Operation<void>) =>
  function* () {
    const queue = queues.get(id);
    if (!queue) return;
    let completed = 0;

    try {
      for (const queuedAction of queue) {
        yield* operation(queuedAction);
        completed += 1;
      }
    } finally {
      cleanUpEntityUpdateQueue(queues, id, queue, completed);
    }
  };

/** Creates a supervisor that serializes updates for each entity key. */
const createEntityUpdateSupervisor = <Command>(
  keyOf: (command: Command) => string,
  decode: (command: Command) => Command
): Supervisor => {
  return function* superviseEntityUpdates(pattern, operation) {
    const queues = new Map<string, Action[]>();
    const activeQueueIds = new Set<string>();
    const actions = useActions(pattern);

    for (const action of yield* each(actions)) {
      // SAFETY: the pattern this supervisor is registered with only matches
      // actions produced by `createEntityUpdateThunk`. Its command value can
      // still be malformed at runtime, so decode it before deriving the key.
      const command = decode((action as EntityUpdateAction<Command>).payload.options);
      const id = keyOf(command);
      const queue = queues.get(id) ?? [];
      queue.push(action);
      queues.set(id, queue);

      if (!activeQueueIds.has(id)) {
        activeQueueIds.add(id);
        // The drain task is fire-and-forget: its failures are contained below
        // and the supervisor never joins it, so the returned Task handle is
        // intentionally discarded rather than awaited.
        void (yield* spawn(function* () {
          try {
            yield* processEntityUpdateQueue(queues, id, operation)();
          } catch {
            // Contain the drain failure so one key's failed write neither
            // terminates the supervisor nor blocks other entity keys. The
            // failing action and its successors stay queued (see
            // processEntityUpdateQueue) for the next dispatch to retry.
          } finally {
            activeQueueIds.delete(id);
          }
        }));
      }
      yield* each.next();
    }
  };
};

/** Store action inputs required by the built-in domain action set. */
export type DomainActionArgs<State extends AnyState = AnyState> = {
  /** Thunk factory the store exposes for creating action creators. */
  thunks: StoreThunks;
  /** Store schema seams the built-in domain actions read and write. */
  schema: {
    /** Applies one or more store updaters inside a store transaction. */
    update: SchemaUpdate<State>;
    /** Repository table used to read the current fixture and write it back. */
    repositories: EntityTable<GitHubRepository, State>;
    /** Issue comment table. */
    issueComments: EntityTable<Comment, State>;
    /** Inline review comment table. */
    reviewComments: EntityTable<Comment, State>;
  };
};

/**
 * Creates a thunk that reads one entity, applies a pure reducer, and writes it.
 *
 * @example
 * ```ts
 * const updateRepository = createEntityUpdateThunk({
 *   name: 'updateRepository',
 *   thunks,
 *   update: schema.update,
 *   table: schema.repositories,
 *   keyOf: repositoryStoreKey,
 *   reduce: applyRepositoryUpdate
 * });
 * ```
 *
 * @param args Store primitives and pure domain functions.
 * @returns A starfx action creator for entity update commands.
 */
export const createEntityUpdateThunk = <Command, Entity extends AnyState, State extends AnyState>(
  args: EntityUpdateThunkArgs<Command, Entity, State>
) => {
  const {name, thunks, update, table, keyOf, decode, reduce} = args;

  return thunks.create<Command>(
    name,
    {supervisor: createEntityUpdateSupervisor(keyOf, decode)},
    function* updateEntity(ctx, next) {
      // Decode before the key lookup and reducer so a runtime caller cannot
      // smuggle non-string values past the public action contract.
      const command = decode(ctx.payload);
      const id = keyOf(command);
      const current = yield* select(table.selectById, {id});

      if (current) {
        yield* update(table.add({[id]: reduce(current, command)}));
      }

      yield* next();
    }
  );
};

/**
 * Builds the package's built-in shared domain write actions.
 *
 * @example
 * ```ts
 * const actions = buildDomainActions({thunks, schema});
 * actions.updateRepository({owner: 'acme', name: 'widgets', changes: {}});
 * ```
 *
 * @param args Store action construction context.
 * @returns Built-in domain action creators.
 */
export const buildDomainActions = <State extends AnyState>(args: DomainActionArgs<State>) => {
  return {
    /** Adds a validated comment to the selected conversation table. */
    createComment: createCommentAction({
      thunks: args.thunks,
      update: args.schema.update,
      issueComments: args.schema.issueComments,
      reviewComments: args.schema.reviewComments
    }),
    /** Applies whitelisted metadata changes to one repository fixture. */
    updateRepository: createEntityUpdateThunk<UpdateRepositoryCommand, GitHubRepository, State>({
      name: 'updateRepository',
      thunks: args.thunks,
      update: args.schema.update,
      table: args.schema.repositories,
      keyOf: repositoryStoreKey,
      decode: decodeUpdateRepositoryCommand,
      reduce: applyRepositoryUpdate
    })
  };
};
