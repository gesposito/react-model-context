// In-page confirmation, framework-free: a tool asks the human through
// `ctx.confirm(...)` and receives a structured decision. The types live in the
// core so the React bindings, the auto deriver and a vanilla caller all type
// `confirm` the same way; the store that queues a request and the dialog that
// answers it belong to the collaboration layer. A request with nobody to show
// it to is declined with reason `awaiting_user_confirmation`, so the tool
// answers inside the ChatGPT client's ~20 s call cap instead of hanging.

/** Reason given when no host is mounted or the human did not answer in time. */
export const AWAITING_USER_CONFIRMATION = "awaiting_user_confirmation";

/** Argument of `ctx.confirm`. */
export interface ConfirmationInput {
  /** One line naming the action, shown as the dialog's heading. */
  title: string;
  /** Free text with the details (the exact change, counts, ids). */
  detail?: string;
  /** Milliseconds to wait for the human; default 15,000. */
  timeoutMs?: number;
}

export type ConfirmationResult = { confirmed: true; reason?: undefined } | { confirmed: false; reason: string };

/** The answer of `ctx.confirm` when nothing above the tool can ask the human. */
export const confirmWithoutHost = (): Promise<ConfirmationResult> =>
  Promise.resolve({ confirmed: false, reason: AWAITING_USER_CONFIRMATION });
