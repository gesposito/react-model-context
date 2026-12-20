// Read-only access to react-dom's per-element expandos (`__reactFiber$<key>`,
// `__reactProps$<key>`). Nothing here mutates a fiber; the walk only reads
// `return`, `child`, `sibling`, `alternate`, `memoizedProps`, `stateNode`,
// `tag` and `type`, the members that have been stable since React 16. The
// suffix of the expando names is random per react-dom instance, so it is
// learned from the first element carrying one.

export interface FiberLike {
  tag: number;
  type: unknown;
  return: FiberLike | null;
  child: FiberLike | null;
  sibling: FiberLike | null;
  alternate: FiberLike | null;
  memoizedProps: Record<string, unknown> | null;
  stateNode: unknown;
}

const HOST_ROOT = 3;
const FORWARD_REF = 11;
const MEMO = 14;

interface ExpandoKeys {
  fiber: string | null;
  props: string | null;
}

const keys: ExpandoKeys = { fiber: null, props: null };

const learnKeys = (element: object): boolean => {
  for (const key of Object.keys(element)) {
    if (key.startsWith("__reactFiber$")) keys.fiber = key;
    else if (key.startsWith("__reactProps$")) keys.props = key;
  }
  return keys.fiber !== null;
};

/** The fiber react-dom attached to `element`, possibly the stale alternate (see `currentFiber`). */
export function fiberOf(element: Element | null): FiberLike | null {
  if (!element) return null;
  if (keys.fiber === null && !learnKeys(element)) return null;
  const fiber = (element as unknown as Record<string, unknown>)[keys.fiber!];
  return fiber && typeof fiber === "object" ? (fiber as FiberLike) : null;
}

/** The props react-dom last committed for the host `element`. */
export function propsOf(
  element: Element | null,
): Record<string, unknown> | null {
  if (!element) return null;
  if (keys.props === null && !learnKeys(element)) return null;
  const props = (element as unknown as Record<string, unknown>)[keys.props!];
  return props && typeof props === "object"
    ? (props as Record<string, unknown>)
    : null;
}

/** A function component, class component, forwardRef or memo fiber. */
export const isComponentFiber = (fiber: FiberLike): boolean =>
  typeof fiber.type === "function" ||
  (fiber.type !== null &&
    typeof fiber.type === "object" &&
    (fiber.tag === FORWARD_REF || fiber.tag === MEMO));

/**
 * React's own `findCurrentFiberUsingSlowPath`: the expando on a host node may
 * point at the alternate that is no longer current, whose `return` chain would
 * read the props of the commit before last. The walk climbs both trees in step
 * and answers which of the two the root is currently rendering.
 */
export function currentFiber(fiber: FiberLike): FiberLike {
  try {
    const alternate = fiber.alternate;
    if (!alternate) return fiber;
    let a: FiberLike = fiber;
    let b: FiberLike = alternate;
    for (;;) {
      const parentA = a.return;
      if (!parentA) break;
      const parentB = parentA.alternate;
      if (!parentB) {
        const grandparent = parentA.return;
        if (grandparent) {
          a = grandparent;
          b = grandparent;
          continue;
        }
        break;
      }
      if (parentA.child === parentB.child) {
        for (let child = parentA.child; child; child = child.sibling) {
          if (child === a) return fiber;
          if (child === b) return alternate;
        }
        return fiber;
      }
      if (a.return !== b.return) {
        a = parentA;
        b = parentB;
      } else {
        let found = false;
        for (let child = parentA.child; child; child = child.sibling) {
          if (child === a) {
            found = true;
            a = parentA;
            b = parentB;
            break;
          }
          if (child === b) {
            found = true;
            b = parentA;
            a = parentB;
            break;
          }
        }
        if (!found) {
          for (let child = parentB.child; child; child = child.sibling) {
            if (child === a) {
              found = true;
              a = parentB;
              b = parentA;
              break;
            }
            if (child === b) {
              found = true;
              b = parentB;
              a = parentA;
              break;
            }
          }
        }
        if (!found) return fiber;
      }
      if (a.alternate !== b) return fiber;
    }
    if (a.tag !== HOST_ROOT) return fiber;
    const root = a.stateNode as { current?: FiberLike } | null;
    return root && root.current === a ? fiber : alternate;
  } catch {
    return fiber;
  }
}

/** Nearest component fiber above `element`, or null when `stopAt` is reached first. */
export function ownerOf(element: Element, stopAt: Element): FiberLike | null {
  const start = fiberOf(element);
  if (!start) return null;
  for (let fiber = currentFiber(start).return; fiber; fiber = fiber.return) {
    if (fiber.stateNode === stopAt) return null;
    if (isComponentFiber(fiber)) return fiber;
  }
  return null;
}

const isReactElement = (value: unknown): boolean =>
  value !== null &&
  typeof value === "object" &&
  "$$typeof" in (value as object);

/** A plain data object carrying an identity key (`id`, `_id`, `key` or `uuid`). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    isReactElement(value)
  )
    return false;
  if (typeof Node !== "undefined" && value instanceof Node) return false;
  return "id" in value || "_id" in value || "key" in value || "uuid" in value;
}

/** The first record-shaped prop of a component (`{ prop, value }`). */
export function recordOf(
  props: Record<string, unknown> | null,
): { prop: string; value: Record<string, unknown> } | null {
  if (!props) return null;
  for (const key of Object.keys(props)) {
    const value = props[key];
    if (isRecord(value)) return { prop: key, value };
  }
  return null;
}

export interface Collection {
  fiber: FiberLike;
  prop: string;
  array: unknown[];
}

/**
 * Nearest ancestor component of `element` holding an array prop (skipping
 * `children` and arrays of React elements). `propName` pins the prop once it
 * has been learned so a later scan finds the same collection.
 */
export function collectionOf(
  element: Element,
  propName?: string | null,
): Collection | null {
  const start = fiberOf(element);
  if (!start) return null;
  for (
    let fiber = currentFiber(start).return;
    fiber && fiber.tag !== HOST_ROOT;
    fiber = fiber.return
  ) {
    if (!isComponentFiber(fiber) || !fiber.memoizedProps) continue;
    for (const key of Object.keys(fiber.memoizedProps)) {
      if (key === "children" || (propName && key !== propName)) continue;
      const value = fiber.memoizedProps[key];
      if (
        Array.isArray(value) &&
        !(value.length > 0 && isReactElement(value[0]))
      ) {
        return { fiber, prop: key, array: value };
      }
    }
  }
  return null;
}

/** The component fiber that renders `element` directly (its nearest component ancestor). */
export function renderingComponentOf(element: Element): FiberLike | null {
  const start = fiberOf(element);
  if (!start) return null;
  for (let fiber = currentFiber(start).return; fiber; fiber = fiber.return) {
    if (isComponentFiber(fiber)) return fiber;
  }
  return null;
}
