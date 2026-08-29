import { defineConfig } from "vitest/config";

// The driver never touches a real browser in the suite: `drive` runs against a
// stub `WebmcpLike` and the CLI against an injected launcher, so the tests are
// plain unit tests in the repository's jsdom environment.
export default defineConfig({
  test: {
    environment: "jsdom",
    globals: false,
    include: ["test/**/*.test.ts"],
  },
});
