// The confirmation surface the core owns: the reason constant and the answer a
// tool gets when nothing above it can ask the human.
import { describe, expect, it } from "vitest";
import { AWAITING_USER_CONFIRMATION, confirmWithoutHost, type ConfirmationResult } from "../src/index";

describe("confirmWithoutHost", () => {
  it("resolves declined with AWAITING_USER_CONFIRMATION", async () => {
    const result: ConfirmationResult = await confirmWithoutHost();
    expect(result).toEqual({ confirmed: false, reason: AWAITING_USER_CONFIRMATION });
    expect(AWAITING_USER_CONFIRMATION).toBe("awaiting_user_confirmation");
  });

  it("narrows to the declined arm of ConfirmationResult", async () => {
    const result = await confirmWithoutHost();
    expect(result.confirmed).toBe(false);
    if (result.confirmed) throw new Error("expected a declined result");
    expect(result.reason).toBe(AWAITING_USER_CONFIRMATION);
  });
});
