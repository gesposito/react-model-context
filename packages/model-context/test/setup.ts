// Shared test setup: React's act() environment flag, so packages that render
// with @testing-library/react inherit the same setup, and an unhandled-rejection
// trap. Vitest reports unhandled rejections on its own, but only as run-level
// errors; the afterEach hook below attributes them to the test that produced
// them, so a registration whose AbortError is dropped fails that test.
import { afterEach } from "vitest";

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const unhandled: unknown[] = [];
process.on("unhandledRejection", (reason) => {
  unhandled.push(reason);
});

afterEach(async () => {
  // Node reports an unhandled rejection after the microtask checkpoint that
  // left it unhandled; one macrotask is enough for it to land in the list.
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (unhandled.length > 0) {
    const reasons = unhandled.splice(0);
    const detail = reasons
      .map((r) => (r instanceof Error ? `${r.name}: ${r.message}` : String(r)))
      .join("; ");
    throw new Error(
      `${reasons.length} unhandled rejection(s) during this test: ${detail}`,
    );
  }
});
