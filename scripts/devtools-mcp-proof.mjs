#!/usr/bin/env node
// Proof that `chrome-devtools-mcp` — the MCP server a coding agent's terminal
// already talks to — reaches a page's WebMCP tools. A Chrome for Testing is
// started with a remote debugging port on the given URL, the server is spawned
// against that port with --categoryExperimentalWebmcp, and the minimal JSON-RPC
// client below drives it over stdio: initialize, tools/list, list_pages,
// select_page, list the page's WebMCP tools, and execute one of them.
//
// It is a runnable example, not a test: it needs a browser and the network.
//
//   node scripts/devtools-mcp-proof.mjs --url http://localhost:3000
//     [--chrome <path to Chrome for Testing>]   (default: $CHROME_PATH)
//     [--port 9333]                             (the remote debugging port)
//     [--tool item.claim --input '{"id":"t4"}'] (skip to only list the tools)
//
// It prints a JSON summary on stdout and its progress on stderr, and exits 0
// when `ok` is true.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const USAGE = `devtools-mcp-proof --url <url> [--chrome <path>] [--port 9333] [--tool <name>] [--input <json>]`;

const parseArgs = (argv) => {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (!name.startsWith("--"))
      throw new Error(`unexpected argument ${JSON.stringify(name)}\n${USAGE}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--"))
      throw new Error(`${name} needs a value\n${USAGE}`);
    args[name.slice(2)] = value;
    index += 1;
  }
  return args;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const note = (...parts) => console.error("[proof]", ...parts);

/** Polls the debugging port until Chrome answers, or gives up. */
const waitForBrowser = async (port, timeoutMs = 30_000) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) return await response.json();
    } catch {
      // Chrome is not listening yet.
    }
    if (Date.now() > deadline)
      throw new Error(`Chrome never opened a debugging port on ${port}`);
    await sleep(200);
  }
};

/** A JSON-RPC client over one child process's stdio, the way an MCP host speaks. */
const stdioClient = (child) => {
  const pending = new Map();
  let buffer = "";
  let nextId = 1;
  child.stdout.on("data", (chunk) => {
    buffer += String(chunk);
    for (
      let newline = buffer.indexOf("\n");
      newline >= 0;
      newline = buffer.indexOf("\n")
    ) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line === "") continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        note("not JSON:", line.slice(0, 200));
        continue;
      }
      const resolve =
        message.id === undefined ? undefined : pending.get(message.id);
      if (resolve) {
        pending.delete(message.id);
        resolve(message);
      }
    }
  });
  return {
    request: (method, params, timeoutMs = 120_000) =>
      new Promise((resolve, reject) => {
        const id = nextId;
        nextId += 1;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, timeoutMs);
        pending.set(id, (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        child.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
        );
      }),
    notify: (method, params) =>
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`,
      ),
  };
};

/** The text of an MCP tool result. */
const textOf = (message) =>
  (message.result?.content ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");

/**
 * The server names its own arguments; map an intent onto whatever its schema
 * calls the tool name and the tool input, so the proof survives a rename.
 */
const argumentsFor = (schema, toolName, input, pageId) => {
  const properties = schema?.properties ?? {};
  const args = {};
  for (const [key, definition] of Object.entries(properties)) {
    if (/tool|name/i.test(key) && definition.type === "string")
      args[key] = toolName;
    else if (/arg|input|param/i.test(key))
      args[key] = definition.type === "string" ? JSON.stringify(input) : input;
  }
  if (properties.pageId !== undefined && pageId !== null)
    args.pageId = Number(pageId);
  return args;
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const url = args.url;
  if (url === undefined) throw new Error(`--url is required\n${USAGE}`);
  const chrome = args.chrome ?? process.env.CHROME_PATH;
  if (chrome === undefined || chrome === "") {
    throw new Error(
      `Chrome for Testing was not found. Pass --chrome <path> or set CHROME_PATH to a Chrome for Testing 151+ binary.\nInstall one with: bunx @puppeteer/browsers install chrome@152`,
    );
  }
  const port = Number(args.port ?? 9333);
  const input = args.input === undefined ? {} : JSON.parse(args.input);

  const summary = {
    ok: false,
    url,
    browser: null,
    server: null,
    pageId: null,
    webmcpTools: [],
    steps: [],
  };
  const profile = await mkdtemp(join(tmpdir(), "devtools-mcp-proof-"));
  const browser = spawn(
    chrome,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      "--enable-features=WebMCP",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${profile}`,
      url,
    ],
    { stdio: "ignore" },
  );
  let server = null;

  try {
    const version = await waitForBrowser(port);
    summary.browser = version.Browser ?? null;
    note("browser", summary.browser);
    // The page registers its tools while the document runs; the server sees
    // whatever is registered when it asks.
    await sleep(1000);

    server = spawn(
      "bunx",
      [
        "chrome-devtools-mcp@latest",
        "--browserUrl",
        `http://127.0.0.1:${port}`,
        "--categoryExperimentalWebmcp",
        "--no-usage-statistics",
      ],
      {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, CI: "1" },
      },
    );
    server.stderr.on("data", (chunk) => {
      const line = String(chunk).trim();
      if (line !== "") note("server:", line.slice(0, 200));
    });
    const mcp = stdioClient(server);

    const step = (name, message) => {
      const text = textOf(message);
      summary.steps.push({
        name,
        error: message.error ?? null,
        isError: message.result?.isError ?? false,
        text: text.slice(0, 1200),
      });
      note(
        name,
        message.error
          ? JSON.stringify(message.error)
          : text.slice(0, 200).replace(/\n/g, " | "),
      );
      return message;
    };

    const initialized = await mcp.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "devtools-mcp-proof", version: "0" },
    });
    summary.server =
      initialized.result?.serverInfo ?? initialized.error ?? null;
    mcp.notify("notifications/initialized", {});

    const listed = await mcp.request("tools/list", {});
    const serverTools = listed.result?.tools ?? [];
    const webmcpTools = serverTools.filter(
      (tool) =>
        /webmcp/i.test(tool.name) || /webmcp/i.test(tool.description ?? ""),
    );
    summary.webmcpTools = webmcpTools.map((tool) => tool.name);
    note(
      `${serverTools.length} server tools, WebMCP ones:`,
      summary.webmcpTools.join(", ") || "none",
    );
    if (webmcpTools.length === 0)
      throw new Error(
        "the server exposes no WebMCP tools; is --categoryExperimentalWebmcp supported by this version?",
      );

    const pages = step(
      "list_pages",
      await mcp.request("tools/call", { name: "list_pages", arguments: {} }),
    );
    const line = textOf(pages)
      .split("\n")
      .find((candidate) => candidate.includes(url));
    summary.pageId =
      (line?.match(/\b(?:id|pageId)[=:]?\s*(\d+)/i) ??
        line?.match(/^\s*(\d+)[:.)\s]/))?.[1] ?? null;
    if (summary.pageId !== null)
      step(
        "select_page",
        await mcp.request("tools/call", {
          name: "select_page",
          arguments: { pageId: Number(summary.pageId) },
        }),
      );

    const lister = webmcpTools.find(
      (tool) =>
        /list|get/i.test(tool.name) && !/call|invoke|execute/i.test(tool.name),
    );
    const caller = webmcpTools.find((tool) =>
      /call|invoke|execute/i.test(tool.name),
    );
    let listedPageTools = null;
    if (lister)
      listedPageTools = step(
        lister.name,
        await mcp.request("tools/call", {
          name: lister.name,
          arguments: argumentsFor(
            lister.inputSchema,
            undefined,
            undefined,
            summary.pageId,
          ),
        }),
      );

    let executed = null;
    if (args.tool !== undefined) {
      if (!caller)
        throw new Error("the server exposes no tool that executes a page tool");
      executed = step(
        caller.name,
        await mcp.request("tools/call", {
          name: caller.name,
          arguments: argumentsFor(
            caller.inputSchema,
            args.tool,
            input,
            summary.pageId,
          ),
        }),
      );
    }

    summary.ok =
      summary.server !== null &&
      summary.webmcpTools.length > 0 &&
      summary.pageId !== null &&
      listedPageTools !== null &&
      listedPageTools.error == null &&
      listedPageTools.result?.isError !== true &&
      (args.tool === undefined ||
        (executed?.error == null && executed?.result?.isError !== true));
  } catch (error) {
    summary.error = error?.stack ?? String(error);
  } finally {
    if (server) server.kill("SIGTERM");
    browser.kill("SIGTERM");
    await rm(profile, { recursive: true, force: true });
  }

  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
};

await main();
