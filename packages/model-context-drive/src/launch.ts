import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import type { Browser, Page, WebMCPTool } from "puppeteer-core";
import type { WebmcpLike, WebmcpTool } from "./types.js";

/**
 * `--enable-features=WebMCP` is what exposes the DevTools domain `page.webmcp`
 * speaks to; the rest keep a fresh profile from opening first-run dialogs over
 * the page.
 */
const CHROME_ARGS = [
  "--enable-features=WebMCP",
  "--no-first-run",
  "--no-default-browser-check",
  "--hide-scrollbars",
];

const DEFAULT_VIEWPORT = { width: 1440, height: 900 };
const DEFAULT_TIMEOUT = 60_000;
/** Page errors are kept short: the transcript is read, not scrolled. */
const CONSOLE_ERROR_CHARS = 300;

const NO_CHROME = `Chrome for Testing was not found. Pass --chrome <path> or set CHROME_PATH to a Chrome for Testing 151+ binary, which mcd launches with --enable-features=WebMCP.
Install one with: bunx @puppeteer/browsers install chrome@152`;

const NO_WEBMCP = `page.webmcp is not available on this page: the browser is not exposing the WebMCP DevTools domain. It has to be Chrome for Testing 151+ launched with --enable-features=WebMCP, which is what mcd passes to the binary from --chrome or CHROME_PATH.`;

export interface LaunchOptions {
  /** Chrome for Testing binary; falls back to `CHROME_PATH` in `env`. */
  chrome?: string;
  /** Default true; `mcd --headful` turns it off to watch the page. */
  headless?: boolean;
  viewport?: { width: number; height: number };
  /** Extra Chrome flags, such as `--remote-debugging-port` for the chrome-devtools-mcp route. */
  args?: readonly string[];
  /** Navigation timeout in milliseconds. */
  timeout?: number;
  /** Where `CHROME_PATH` is read from; defaults to the process environment. */
  env?: Record<string, string | undefined>;
}

/** An open tab with its tools reachable, plus what a QA script needs to look at the DOM. */
export interface Session {
  url: string;
  /** `browser.version()`, recorded in the transcript. */
  browser: string;
  page: Page;
  webmcp: WebmcpLike;
  /** Console errors and page errors, appended to while the session is open. */
  consoleErrors: string[];
  close(): Promise<void>;
}

/** The narrow view of one tool that `drive` uses; nothing else of Puppeteer's crosses over. */
const toDriverTool = (tool: WebMCPTool): WebmcpTool => ({
  name: tool.name,
  description: tool.description,
  // Chrome 152 reports this as a JSON string, which the declared type does not
  // admit; `parseSchema` normalises whichever of the two arrives.
  inputSchema: tool.inputSchema as unknown,
  annotations: tool.annotations,
  execute: (input: unknown) => tool.execute(input as object),
});

/**
 * Opens a Chrome for Testing on `url` and hands back the tab's `page.webmcp`
 * behind the `WebmcpLike` interface `drive` runs against. Nothing here decides
 * what to do with the page; that is the steps' job.
 */
export async function launch(
  url: string,
  options: LaunchOptions = {},
): Promise<Session> {
  const env = options.env ?? process.env;
  const executablePath = options.chrome ?? env["CHROME_PATH"];
  if (executablePath === undefined || executablePath === "")
    throw new Error(NO_CHROME);

  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  const profile = await mkdtemp(join(tmpdir(), "mcd-profile-"));
  let browser: Browser;
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: options.headless ?? true,
      args: [
        ...CHROME_ARGS,
        `--window-size=${viewport.width},${viewport.height}`,
        ...(options.args ?? []),
      ],
      userDataDir: profile,
      // Puppeteer's own signal handlers end the process with 130 on Ctrl-C.
      // `mcd watch` runs until it is interrupted and has to print its
      // transcript afterwards, so the session's `close` does the cleanup.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
  } catch (error) {
    await rm(profile, { recursive: true, force: true });
    throw new Error(
      `${NO_CHROME}\n\n${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const consoleErrors: string[] = [];
  const close = async (): Promise<void> => {
    await browser.close().catch(() => undefined);
    await rm(profile, { recursive: true, force: true });
  };

  try {
    const version = await browser.version();
    const page = await browser.newPage();
    await page.setViewport({ ...viewport, deviceScaleFactor: 1 });
    page.on("console", (message) => {
      if (message.type() === "error")
        consoleErrors.push(message.text().slice(0, CONSOLE_ERROR_CHARS));
    });
    page.on("pageerror", (error) =>
      consoleErrors.push(
        `pageerror: ${String(error).slice(0, CONSOLE_ERROR_CHARS)}`,
      ),
    );

    await page.goto(url, {
      waitUntil: "networkidle0",
      timeout: options.timeout ?? DEFAULT_TIMEOUT,
    });

    const native = page.webmcp;
    if (native === undefined || typeof native.tools !== "function")
      throw new Error(NO_WEBMCP);
    const webmcp: WebmcpLike = {
      tools: () => native.tools().map(toDriverTool),
      on: (event, listener) => native.on(event, listener),
      off: (event, listener) => native.off(event, listener),
    };

    return { url, browser: version, page, webmcp, consoleErrors, close };
  } catch (error) {
    await close();
    throw error;
  }
}
