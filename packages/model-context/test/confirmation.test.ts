// The confirmation surface the core owns: the reason constants, the queue a
// host answers, and the DECLINED result a tool hands back to the agent.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AWAITING_USER_CONFIRMATION,
  DECLINED_BY_USER,
  DEFAULT_CONFIRM_TIMEOUT_MS,
  confirmWithoutHost,
  createConfirmationStore,
  declined,
  type ConfirmationOrigin,
  type ConfirmationOutcome,
  type ConfirmationResult,
} from "../src/index";

const originOf = (
  tool: string,
  outcomes: Array<[ConfirmationOutcome, string | undefined]>,
): ConfirmationOrigin => ({
  tool,
  invocationId: "inv_1",
  onSettle: (outcome, reason) => {
    outcomes.push([outcome, reason]);
  },
});

afterEach(() => {
  vi.useRealTimers();
});

describe("confirmWithoutHost", () => {
  it("resolves declined with AWAITING_USER_CONFIRMATION", async () => {
    const result: ConfirmationResult = await confirmWithoutHost();
    expect(result).toEqual({
      confirmed: false,
      reason: AWAITING_USER_CONFIRMATION,
    });
    expect(AWAITING_USER_CONFIRMATION).toBe("awaiting_user_confirmation");
  });

  it("narrows to the declined arm of ConfirmationResult", async () => {
    const result = await confirmWithoutHost();
    expect(result.confirmed).toBe(false);
    if (result.confirmed) throw new Error("expected a declined result");
    expect(result.reason).toBe(AWAITING_USER_CONFIRMATION);
  });
});

describe("collaboration-layer: ctx.confirm outcomes (the store behind it)", () => {
  it("resolves confirmed when a host confirms the pending request", async () => {
    const outcomes: Array<[ConfirmationOutcome, string | undefined]> = [];
    const store = createConfirmationStore();
    store.attachHost();
    const answer = store.request(
      { title: "Clear the board?", detail: "3 notes" },
      originOf("clear", outcomes),
    );
    const pending = store.getPending()!;
    expect(pending).toMatchObject({
      tool: "clear",
      title: "Clear the board?",
      detail: "3 notes",
      invocationId: "inv_1",
    });
    expect(pending.id).toMatch(/^confirm_\d+$/);
    expect(pending.expiresAt - pending.createdAt).toBe(
      DEFAULT_CONFIRM_TIMEOUT_MS,
    );
    expect(store.getQueue()).toEqual([pending]);
    pending.confirm();
    await expect(answer).resolves.toEqual({ confirmed: true });
    expect(outcomes).toEqual([["confirmed", undefined]]);
    expect(store.getPending()).toBeNull();
  });

  it("relays the reason the human typed, trimmed", async () => {
    const outcomes: Array<[ConfirmationOutcome, string | undefined]> = [];
    const store = createConfirmationStore();
    store.attachHost();
    const answer = store.request(
      { title: "Clear?" },
      originOf("clear", outcomes),
    );
    store.getPending()!.decline("  not yet  ");
    await expect(answer).resolves.toEqual({
      confirmed: false,
      reason: "not yet",
    });
    expect(outcomes).toEqual([["declined", "not yet"]]);
  });

  it("declines with DECLINED_BY_USER when no reason is typed", async () => {
    const store = createConfirmationStore();
    store.attachHost();
    const blank = store.request(
      { title: "Clear?" },
      { tool: "clear", invocationId: null },
    );
    store.getPending()!.decline("   ");
    await expect(blank).resolves.toEqual({
      confirmed: false,
      reason: DECLINED_BY_USER,
    });
    const missing = store.request(
      { title: "Clear?" },
      { tool: "clear", invocationId: null },
    );
    store.getPending()!.decline();
    await expect(missing).resolves.toEqual({
      confirmed: false,
      reason: DECLINED_BY_USER,
    });
    expect(DECLINED_BY_USER).toBe("declined_by_user");
  });

  it("declines with awaiting_user_confirmation once the timeout passes", async () => {
    vi.useFakeTimers();
    const outcomes: Array<[ConfirmationOutcome, string | undefined]> = [];
    const store = createConfirmationStore({ defaultTimeoutMs: 50 });
    store.attachHost();
    const answer = store.request(
      { title: "Clear?" },
      originOf("clear", outcomes),
    );
    vi.advanceTimersByTime(49);
    expect(store.getPending()).not.toBeNull();
    vi.advanceTimersByTime(1);
    await expect(answer).resolves.toEqual({
      confirmed: false,
      reason: AWAITING_USER_CONFIRMATION,
    });
    expect(outcomes).toEqual([["timed_out", AWAITING_USER_CONFIRMATION]]);
    expect(store.getPending()).toBeNull();
  });

  it("prefers the request's own timeoutMs over the store default", async () => {
    vi.useFakeTimers();
    const store = createConfirmationStore({ defaultTimeoutMs: 5_000 });
    store.attachHost();
    const answer = store.request(
      { title: "Clear?", timeoutMs: 20 },
      { tool: "clear", invocationId: null },
    );
    expect(store.getPending()!.timeoutMs).toBe(20);
    vi.advanceTimersByTime(20);
    await expect(answer).resolves.toEqual({
      confirmed: false,
      reason: AWAITING_USER_CONFIRMATION,
    });
  });

  it("settles unhosted at once while no host is attached", async () => {
    const outcomes: Array<[ConfirmationOutcome, string | undefined]> = [];
    const store = createConfirmationStore();
    expect(store.hostCount()).toBe(0);
    await expect(
      store.request({ title: "Clear?" }, originOf("clear", outcomes)),
    ).resolves.toEqual({
      confirmed: false,
      reason: AWAITING_USER_CONFIRMATION,
    });
    expect(outcomes).toEqual([["unhosted", AWAITING_USER_CONFIRMATION]]);
    expect(store.getQueue()).toEqual([]);
  });

  it("counts hosts so the last one to leave stops the queue", async () => {
    const store = createConfirmationStore();
    const detachFirst = store.attachHost();
    const detachSecond = store.attachHost();
    expect(store.hostCount()).toBe(2);
    detachFirst();
    detachFirst();
    expect(store.hostCount()).toBe(1);
    const queued = store.request(
      { title: "Clear?" },
      { tool: "clear", invocationId: null },
    );
    expect(store.getPending()).not.toBeNull();
    store.getPending()!.confirm();
    await expect(queued).resolves.toEqual({ confirmed: true });
    detachSecond();
    await expect(
      store.request({ title: "Clear?" }, { tool: "clear", invocationId: null }),
    ).resolves.toEqual({
      confirmed: false,
      reason: AWAITING_USER_CONFIRMATION,
    });
  });

  it("declines every open request on dispose and answers a request only once", async () => {
    const outcomes: Array<[ConfirmationOutcome, string | undefined]> = [];
    const store = createConfirmationStore();
    store.attachHost();
    const first = store.request(
      { title: "Clear?" },
      originOf("clear", outcomes),
    );
    const second = store.request(
      { title: "Move?" },
      originOf("move", outcomes),
    );
    expect(store.getQueue()).toHaveLength(2);
    const stale = store.getPending()!;
    store.dispose();
    await expect(first).resolves.toEqual({
      confirmed: false,
      reason: AWAITING_USER_CONFIRMATION,
    });
    await expect(second).resolves.toEqual({
      confirmed: false,
      reason: AWAITING_USER_CONFIRMATION,
    });
    expect(outcomes.map(([outcome]) => outcome)).toEqual([
      "timed_out",
      "timed_out",
    ]);
    stale.confirm();
    await expect(first).resolves.toEqual({
      confirmed: false,
      reason: AWAITING_USER_CONFIRMATION,
    });
    expect(store.getQueue()).toEqual([]);
  });

  it("publishes a new frozen queue to subscribers on every change", async () => {
    const store = createConfirmationStore();
    store.attachHost();
    const seen: Array<readonly unknown[]> = [];
    const unsubscribe = store.subscribe(() => seen.push(store.getQueue()));
    const answer = store.request(
      { title: "Clear?" },
      { tool: "clear", invocationId: null },
    );
    expect(seen).toHaveLength(1);
    expect(Object.isFrozen(seen[0])).toBe(true);
    store.getPending()!.confirm();
    await answer;
    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBe(seen[1]);
    unsubscribe();
    const again = store.request(
      { title: "Again?" },
      { tool: "clear", invocationId: null },
    );
    store.getPending()!.confirm();
    await again;
    expect(seen).toHaveLength(2);
  });
});

describe("collaboration-layer: declined() builds the agent-facing result", () => {
  it("relays the human's reason in the code, the reason field and the message", () => {
    expect(declined("not yet")).toEqual({
      ok: false,
      error: {
        code: "DECLINED",
        message: "The human declined this action: not yet",
        reason: "not yet",
      },
    });
  });

  it("defaults to declined_by_user and explains a missing confirmation", () => {
    expect(declined()).toEqual({
      ok: false,
      error: {
        code: "DECLINED",
        message: `The human declined this action: ${DECLINED_BY_USER}`,
        reason: DECLINED_BY_USER,
      },
    });
    expect(declined(AWAITING_USER_CONFIRMATION)).toEqual({
      ok: false,
      error: {
        code: "DECLINED",
        message:
          "The action needs the human's confirmation in the page and none was given in time.",
        reason: AWAITING_USER_CONFIRMATION,
      },
    });
  });
});
