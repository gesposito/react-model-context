// In-page confirmation, framework-free: a tool asks the human through
// `ctx.confirm(...)`, the request is queued in the store here, a host in the
// page answers it, and the tool receives a structured decision. Nothing here
// depends on React or on the browser, so the React bindings, the auto deriver
// and a vanilla caller all type and answer `confirm` the same way. A request
// with nobody to show it to, or one the human leaves open past its timeout, is
// declined with reason `awaiting_user_confirmation`, so the tool answers inside
// the ChatGPT client's ~20 s call cap instead of hanging.
import type { ToolFailure } from "./registry";

/** Default wait for a human answer, under the ChatGPT client's ~20 s cap per call. */
export const DEFAULT_CONFIRM_TIMEOUT_MS = 15_000;

/** Reason given when no host is mounted or the human did not answer in time. */
export const AWAITING_USER_CONFIRMATION = "awaiting_user_confirmation";

/** Reason given when the human declines without typing one. */
export const DECLINED_BY_USER = "declined_by_user";

/** Argument of `ctx.confirm`. */
export interface ConfirmationInput {
  /** One line naming the action, shown as the dialog's heading. */
  title: string;
  /** Free text with the details (the exact change, counts, ids). */
  detail?: string;
  /** Milliseconds to wait for the human; default 15,000. */
  timeoutMs?: number;
}

export type ConfirmationResult =
  | { confirmed: true; reason?: undefined }
  | { confirmed: false; reason: string };

/** What a confirmation host renders and answers. */
export interface ConfirmationRequest {
  id: string;
  /** Full name of the tool that asked. */
  tool: string;
  /** `ctx.invocationId` of the call; `null` for a caller outside the hooks. */
  invocationId: string | null;
  title: string;
  detail: string | undefined;
  createdAt: number;
  timeoutMs: number;
  /** Epoch milliseconds after which the request declines itself. */
  expiresAt: number;
  confirm(): void;
  decline(reason?: string): void;
}

/** A tool result telling the agent the human declined. */
export interface DeclinedResult extends ToolFailure {
  ok: false;
  error: { code: "DECLINED"; message: string; reason: string };
}

/** Builds the DECLINED result a tool returns after `ctx.confirm` came back `confirmed: false`. */
export function declined(reason: string = DECLINED_BY_USER): DeclinedResult {
  const message =
    reason === AWAITING_USER_CONFIRMATION
      ? "The action needs the human's confirmation in the page and none was given in time."
      : `The human declined this action: ${reason}`;
  return { ok: false, error: { code: "DECLINED", message, reason } };
}

/** The answer of `ctx.confirm` when nothing above the tool can ask the human. */
export const confirmWithoutHost = (): Promise<ConfirmationResult> =>
  Promise.resolve({ confirmed: false, reason: AWAITING_USER_CONFIRMATION });

/** How a request was settled, as recorded on the activity entry. */
export type ConfirmationOutcome =
  "confirmed" | "declined" | "timed_out" | "unhosted";

export interface ConfirmationStoreOptions {
  /** Wait applied to a request that gives no `timeoutMs` (default 15,000). */
  defaultTimeoutMs?: number;
}

/** Who asks, and where the outcome is reported (the activity feed). */
export interface ConfirmationOrigin {
  tool: string;
  invocationId: string | null;
  onSettle?: (outcome: ConfirmationOutcome, reason: string | undefined) => void;
}

export interface ConfirmationStore {
  /** Queues a request; resolves when answered, timed out, or at once when no host is attached. */
  request(
    input: ConfirmationInput,
    origin: ConfirmationOrigin,
  ): Promise<ConfirmationResult>;
  /** Marks a host as mounted; returns the function that unmounts it. */
  attachHost(): () => void;
  hostCount(): number;
  /** The oldest open request, or `null`. */
  getPending(): ConfirmationRequest | null;
  getQueue(): readonly ConfirmationRequest[];
  subscribe(listener: () => void): () => void;
  /** Declines everything still open (the provider unmounting). */
  dispose(): void;
}

let requestCounter = 0;

/**
 * The queue behind `ctx.confirm`. Hosts are reference-counted, so any number of
 * components may be mounted to answer; the queue is a frozen array replaced on
 * change, so an external-store subscriber sees a new reference per change.
 */
export function createConfirmationStore(
  options: ConfirmationStoreOptions = {},
): ConfirmationStore {
  const defaultTimeoutMs =
    options.defaultTimeoutMs ?? DEFAULT_CONFIRM_TIMEOUT_MS;
  const listeners = new Set<() => void>();
  const expirers = new Map<string, () => void>();
  let queue: readonly ConfirmationRequest[] = Object.freeze([]);
  let hosts = 0;

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const remove = (request: ConfirmationRequest): void => {
    expirers.delete(request.id);
    if (!queue.includes(request)) return;
    queue = Object.freeze(queue.filter((candidate) => candidate !== request));
    notify();
  };

  const request: ConfirmationStore["request"] = (input, origin) => {
    requestCounter += 1;
    const timeoutMs = input.timeoutMs ?? defaultTimeoutMs;
    const createdAt = Date.now();
    return new Promise<ConfirmationResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const settle = (
        outcome: ConfirmationOutcome,
        result: ConfirmationResult,
      ): void => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        remove(entry);
        origin.onSettle?.(outcome, result.reason);
        resolve(result);
      };
      const entry: ConfirmationRequest = {
        id: `confirm_${requestCounter}`,
        tool: origin.tool,
        invocationId: origin.invocationId,
        title: input.title,
        detail: input.detail,
        createdAt,
        timeoutMs,
        expiresAt: createdAt + timeoutMs,
        confirm: () => settle("confirmed", { confirmed: true }),
        decline: (reason) => {
          const trimmed = typeof reason === "string" ? reason.trim() : "";
          settle("declined", {
            confirmed: false,
            reason: trimmed === "" ? DECLINED_BY_USER : trimmed,
          });
        },
      };
      // Nothing is mounted to show the request, so the tool is answered now
      // rather than left waiting for a dialog that will never appear.
      if (hosts === 0) {
        settle("unhosted", {
          confirmed: false,
          reason: AWAITING_USER_CONFIRMATION,
        });
        return;
      }
      queue = Object.freeze([...queue, entry]);
      const expire = () =>
        settle("timed_out", {
          confirmed: false,
          reason: AWAITING_USER_CONFIRMATION,
        });
      expirers.set(entry.id, expire);
      timer = setTimeout(expire, timeoutMs);
      notify();
    });
  };

  return {
    request,
    attachHost() {
      hosts += 1;
      let attached = true;
      return () => {
        if (!attached) return;
        attached = false;
        hosts -= 1;
      };
    },
    hostCount: () => hosts,
    getPending: () => queue[0] ?? null,
    getQueue: () => queue,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      for (const expire of [...expirers.values()]) expire();
    },
  };
}
