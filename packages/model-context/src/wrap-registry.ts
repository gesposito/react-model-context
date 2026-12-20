// A registry view that wraps every `execute` handed to `acquire` and `update`,
// so a collaboration layer above can put `ctx.confirm` on the context a tool
// receives and link the confirmation outcome and the invocation id onto the
// feed entry the registry opened for the call. Every other member delegates to
// the wrapped registry, the activity feed included, so the view shares the one
// browser registration and the one feed: a tree with and without the wrapper
// costs the host the same.
import type { Registry, ToolHandle } from "./registry";
import type { ToolDefinition } from "./types";

/** Given the tool's full name and its `execute`, returns the `execute` to register. */
export type ExecuteWrapper = (
  tool: string,
  execute: ToolDefinition<any>["execute"],
) => ToolDefinition<any>["execute"];

export function wrapRegistry(base: Registry, wrap: ExecuteWrapper): Registry {
  const wrapDefinition = (def: ToolDefinition<any>): ToolDefinition<any> => ({
    ...def,
    execute: wrap(def.name, def.execute),
  });

  // The handle is a view too: `update` carries a new definition, so its
  // `execute` is wrapped the same way, and the readable members follow the
  // underlying handle as its status changes.
  const wrapHandle = (handle: ToolHandle): ToolHandle => ({
    get name() {
      return handle.name;
    },
    get status() {
      return handle.status;
    },
    get error() {
      return handle.error;
    },
    get fingerprint() {
      return handle.fingerprint;
    },
    update: (def, options) => handle.update(wrapDefinition(def), options),
    release: () => handle.release(),
    subscribe: (listener) => handle.subscribe(listener),
  });

  return {
    acquire: (def, options) =>
      wrapHandle(base.acquire(wrapDefinition(def), options)),
    claims: (name) => base.claims(name),
    isClaimed: (name, source) => base.isClaimed(name, source),
    get support() {
      return base.support;
    },
    get client() {
      return base.client;
    },
    get budget() {
      return base.budget;
    },
    get activity() {
      return base.activity;
    },
    getModelContext: () => base.getModelContext(),
    getSnapshot: () => base.getSnapshot(),
    subscribe: (listener) => base.subscribe(listener),
    dispose: () => base.dispose(),
  };
}
