// Declarative WebMCP forms in React (a Chrome-only progressive enhancement):
// the `toolname` family of attributes typed on the intrinsic elements, and
// `useAgentSubmit`, the bridge between Chrome's agent-invoked submit event
// and a React action. Importing this entry is enough for the attribute types;
// the runtime part is the one hook.
import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type FormEvent,
} from "react";
import { classifyThrown } from "model-context";
import { useRegistry } from "../context";

declare module "react" {
  interface FormHTMLAttributes<T> {
    /** Registers the form as a WebMCP tool in Chrome; `[A-Za-z0-9_.-]{1,128}`. */
    toolname?: string;
    tooltitle?: string;
    /** What the tool does; the field labels and `toolparamdescription`s describe the parameters. */
    tooldescription?: string;
    /** Present (`""`) when the agent may submit the form itself; absent when the human keeps the final click. */
    toolautosubmit?: "";
  }
  interface InputHTMLAttributes<T> {
    toolparamtitle?: string;
    /** Describes this field as a parameter of the enclosing `toolname` form. */
    toolparamdescription?: string;
  }
  interface SelectHTMLAttributes<T> {
    toolparamtitle?: string;
    toolparamdescription?: string;
  }
  interface TextareaHTMLAttributes<T> {
    toolparamtitle?: string;
    toolparamdescription?: string;
  }
}

/** The submit event Chrome dispatches for a `toolname` form the agent filled. */
export interface AgentSubmitEvent extends SubmitEvent {
  /** `true` when the agent submitted the form (Chrome); absent for a human submit. */
  agentInvoked?: boolean;
  /** Hands the agent the tool result; must be called before the event's dispatch returns. */
  respondWith?(result: Promise<unknown>): void;
}

export type AgentSubmitHandler<T> = (
  form: HTMLFormElement,
  event: AgentSubmitEvent,
) => T | Promise<T>;

export interface AgentSubmitOptions {
  /** Runs for a human submit; the event is not prevented, so a React `action` or a native submit proceeds. */
  onHumanSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  /** Maps a thrown error to the result given to the agent; default `{ ok: false, error: { code, message } }`. */
  onError?: (error: unknown) => unknown;
}

const useIsomorphicLayoutEffect =
  typeof document !== "undefined" ? useLayoutEffect : useEffect;

/** The form's fields as a plain object for the activity feed; files become their names. */
function formEntries(form: HTMLFormElement): Record<string, string> {
  const summary: Record<string, string> = {};
  if (typeof FormData === "undefined") return summary;
  for (const [key, value] of new FormData(form).entries()) {
    summary[key] = typeof value === "string" ? value : `[file ${value.name}]`;
  }
  return summary;
}

/**
 * Returns an `onSubmit` for a `toolname` form. For an agent submit
 * (`nativeEvent.agentInvoked`) it calls `preventDefault()`, hands the agent
 * a promise through `respondWith` before anything else, then runs `handler`
 * inside `startTransition` and resolves the promise with its result; the
 * order matters because react-dom skips a React 19 `action` once the event
 * is prevented and Chrome needs `respondWith` during dispatch. A human submit
 * passes through untouched. Every agent submit opens an entry in the nearest
 * registry's activity feed under the form's `toolname`.
 */
export function useAgentSubmit<T>(
  handler: AgentSubmitHandler<T>,
  options: AgentSubmitOptions = {},
): (event: FormEvent<HTMLFormElement>) => void {
  const registry = useRegistry();
  const latest = useRef({ handler, options });
  useIsomorphicLayoutEffect(() => {
    latest.current = { handler, options };
  });

  return useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      const native = event.nativeEvent as AgentSubmitEvent;
      if (
        native.agentInvoked !== true ||
        typeof native.respondWith !== "function"
      ) {
        latest.current.options.onHumanSubmit?.(event);
        return;
      }
      event.preventDefault();
      let resolve!: (value: unknown) => void;
      const result = new Promise<unknown>((settle) => {
        resolve = settle;
      });
      native.respondWith(result);

      const form = event.currentTarget;
      const tool = form.getAttribute("toolname") ?? "form";
      const entry = registry.activity.begin(tool, formEntries(form));
      startTransition(async () => {
        try {
          const value = await latest.current.handler(form, native);
          const settled = value === undefined ? null : value;
          registry.activity.settle(entry.id, settled);
          resolve(settled);
        } catch (error) {
          let mapped: unknown;
          const onError = latest.current.options.onError;
          if (onError) {
            try {
              mapped = await onError(error);
            } catch (mapperError) {
              const { code, message } = classifyThrown(mapperError);
              mapped = { ok: false, error: { code, message } };
            }
          } else {
            const { code, message } = classifyThrown(error);
            mapped = { ok: false, error: { code, message } };
          }
          const settled = mapped === undefined ? null : mapped;
          registry.activity.settle(entry.id, settled);
          resolve(settled);
        }
      });
    },
    [registry],
  );
}
