// The browser shell, with puppeteer-core mocked: which flags Chrome is given,
// where the profile goes, what happens when the page has no `page.webmcp`, and
// the adapter that narrows a real tool down to what `drive` uses.
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  launches: [] as Record<string, unknown>[],
  viewports: [] as unknown[],
  gotos: [] as { url: string; options: unknown }[],
  pageListeners: new Map<string, (payload: unknown) => void>(),
  closes: 0,
  webmcp: undefined as unknown,
  launchError: undefined as unknown,
}));

vi.mock("puppeteer-core", () => ({
  default: {
    launch: async (options: Record<string, unknown>) => {
      if (state.launchError !== undefined) throw state.launchError;
      state.launches.push(options);
      return {
        version: async () => "Chrome/152.0.7977.64",
        close: async () => {
          state.closes += 1;
        },
        newPage: async () => ({
          setViewport: async (viewport: unknown) => {
            state.viewports.push(viewport);
          },
          on: (event: string, listener: (payload: unknown) => void) => {
            state.pageListeners.set(event, listener);
          },
          goto: async (url: string, options: unknown) => {
            state.gotos.push({ url, options });
          },
          get webmcp() {
            return state.webmcp;
          },
        }),
      };
    },
  },
}));

const { launch } = await import("../src/launch.js");

const nativeTool = {
  name: "item.claim",
  description: "Claim an item",
  inputSchema: '{"type":"object"}',
  annotations: { readOnly: false },
  execute: async (input: unknown) => ({
    status: "Completed",
    output: JSON.stringify({ ok: true, input }),
  }),
};

const nativeWebmcp = () => {
  const subscribed: string[] = [];
  const unsubscribed: string[] = [];
  return {
    subscribed,
    unsubscribed,
    tools: () => [nativeTool],
    on: (event: string) => subscribed.push(event),
    off: (event: string) => unsubscribed.push(event),
  };
};

const lastLaunch = (): Record<string, unknown> =>
  state.launches[state.launches.length - 1] as Record<string, unknown>;

beforeEach(() => {
  state.launches.length = 0;
  state.viewports.length = 0;
  state.gotos.length = 0;
  state.pageListeners.clear();
  state.closes = 0;
  state.webmcp = nativeWebmcp();
  state.launchError = undefined;
});

describe("agent-drivers: Commands and exit codes - the browser shell", () => {
  it("launches the binary with the WebMCP feature flag, a fresh profile and the viewport", async () => {
    const session = await launch("http://localhost:3000", {
      chrome: "/opt/chrome",
      env: {},
    });

    const options = lastLaunch();
    expect(options["executablePath"]).toBe("/opt/chrome");
    expect(options["headless"]).toBe(true);
    expect(options["args"]).toContain("--enable-features=WebMCP");
    expect(options["args"]).toContain("--window-size=1440,900");
    expect(String(options["userDataDir"])).toContain(tmpdir());
    expect(existsSync(String(options["userDataDir"]))).toBe(true);
    expect(state.viewports).toEqual([
      { width: 1440, height: 900, deviceScaleFactor: 1 },
    ]);
    expect(state.gotos).toEqual([
      {
        url: "http://localhost:3000",
        options: { waitUntil: "networkidle0", timeout: 60_000 },
      },
    ]);
    expect(session.url).toBe("http://localhost:3000");
    expect(session.browser).toBe("Chrome/152.0.7977.64");

    await session.close();
    expect(state.closes).toBe(1);
    expect(existsSync(String(options["userDataDir"]))).toBe(false);
  });

  it("leaves Puppeteer's own signal handlers off, so an interrupted watch still prints its transcript", async () => {
    const session = await launch("http://localhost:3000", {
      chrome: "/opt/chrome",
      env: {},
    });

    expect(lastLaunch()).toMatchObject({
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });

    await session.close();
  });

  it("takes the binary from CHROME_PATH, and --chrome wins over it", async () => {
    const fromEnv = await launch("http://localhost:3000", {
      env: { CHROME_PATH: "/from/env" },
    });
    expect(lastLaunch()["executablePath"]).toBe("/from/env");
    await fromEnv.close();

    const fromFlag = await launch("http://localhost:3000", {
      chrome: "/from/flag",
      env: { CHROME_PATH: "/from/env" },
    });
    expect(lastLaunch()["executablePath"]).toBe("/from/flag");
    await fromFlag.close();
  });

  it("passes the headful, timeout and extra-argument options through", async () => {
    const session = await launch("http://localhost:3000", {
      chrome: "/opt/chrome",
      env: {},
      headless: false,
      timeout: 5_000,
      args: ["--remote-debugging-port=9222"],
      viewport: { width: 800, height: 600 },
    });

    expect(lastLaunch()["headless"]).toBe(false);
    expect(lastLaunch()["args"]).toContain("--remote-debugging-port=9222");
    expect(state.gotos[0]?.options).toEqual({
      waitUntil: "networkidle0",
      timeout: 5_000,
    });
    expect(state.viewports).toEqual([
      { width: 800, height: 600, deviceScaleFactor: 1 },
    ]);

    await session.close();
  });

  it("names --chrome, CHROME_PATH and the download hint when no binary is configured", async () => {
    await expect(launch("http://localhost:3000", { env: {} })).rejects.toThrow(
      /--chrome/,
    );
    await expect(
      launch("http://localhost:3000", { env: { CHROME_PATH: "" } }),
    ).rejects.toThrow(/bunx @puppeteer\/browsers install chrome@152/);
    expect(state.launches).toEqual([]);
  });

  it("closes the browser and names the feature flag when the page has no page.webmcp", async () => {
    state.webmcp = undefined;

    await expect(
      launch("http://localhost:3000", { chrome: "/opt/chrome", env: {} }),
    ).rejects.toThrow(/--enable-features=WebMCP/);
    expect(state.closes).toBe(1);
    expect(existsSync(String(lastLaunch()["userDataDir"]))).toBe(false);
  });

  it("reports a browser that would not start with the same hint", async () => {
    state.launchError = new Error("spawn ENOENT");

    await expect(
      launch("http://localhost:3000", { chrome: "/opt/chrome", env: {} }),
    ).rejects.toThrow(/spawn ENOENT/);
    await expect(
      launch("http://localhost:3000", { chrome: "/opt/chrome", env: {} }),
    ).rejects.toThrow(/CHROME_PATH/);
  });

  it("collects console errors and page errors, and ignores other console messages", async () => {
    const session = await launch("http://localhost:3000", {
      chrome: "/opt/chrome",
      env: {},
    });

    state.pageListeners.get("console")?.({
      type: () => "error",
      text: () => "TypeError: boom",
    });
    state.pageListeners.get("console")?.({
      type: () => "log",
      text: () => "hello",
    });
    state.pageListeners.get("pageerror")?.(new Error("render failed"));

    expect(session.consoleErrors).toEqual([
      "TypeError: boom",
      "pageerror: Error: render failed",
    ]);

    await session.close();
  });

  it("hands drive a tool narrowed to name, description, schema, annotations and execute", async () => {
    const session = await launch("http://localhost:3000", {
      chrome: "/opt/chrome",
      env: {},
    });

    const [tool] = session.webmcp.tools();
    expect(tool?.name).toBe("item.claim");
    expect(tool?.description).toBe("Claim an item");
    expect(tool?.inputSchema).toBe('{"type":"object"}');
    expect(tool?.annotations).toEqual({ readOnly: false });
    expect(await tool?.execute({ id: "t4" })).toEqual({
      status: "Completed",
      output: '{"ok":true,"input":{"id":"t4"}}',
    });

    const listener = (): void => undefined;
    session.webmcp.on("toolinvoked", listener);
    session.webmcp.off?.("toolinvoked", listener);
    expect(
      (state.webmcp as ReturnType<typeof nativeWebmcp>).subscribed,
    ).toEqual(["toolinvoked"]);
    expect(
      (state.webmcp as ReturnType<typeof nativeWebmcp>).unsubscribed,
    ).toEqual(["toolinvoked"]);

    await session.close();
  });
});
