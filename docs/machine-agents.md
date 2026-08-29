# Machine agents

A browser agent is one caller of a page's tools. The other is a process outside
the page — a coding agent in a terminal — reaching the open tab through
DevTools. `packages/model-context-drive` makes that path a command, `mcd`, and
its JSON transcript the artifact a QA run keeps.

There are two routes to the same DevTools domain, and this page covers both:
`mcd`, which drives the tab through Puppeteer's `page.webmcp`, and
`chrome-devtools-mcp`, the MCP server a coding agent already speaks to.

## Chrome for Testing

WebMCP is behind a flag. `document.modelContext` reaches a page on Chrome
152/153 through `chrome://flags/#enable-webmcp-testing` or an origin trial
(a meta tag or an `Origin-Trial` response header), plus
`Permissions-Policy: tools=(self)` on the document. A browser launched for
automation takes the feature flag on the command line instead, which is what
`mcd` passes:

```
--enable-features=WebMCP
```

Neither `mcd` nor the proof script downloads a browser. Install one once and
point at it:

```bash
bunx @puppeteer/browsers install chrome@152
export CHROME_PATH="…/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
```

`--chrome <path>` overrides `CHROME_PATH` on any command. Without either, every
command exits 2 and says so.

## The mcd command

```bash
bun run drive -- list http://localhost:3000        # from the repository root
mcd list http://localhost:3000                     # from a package that installed it
```

| command | what it does |
|---|---|
| `mcd list <url>` | lists the tools the page registers |
| `mcd call <url> <tool> [json]` | lists, then calls one tool with a JSON object as its input |
| `mcd watch <url>` | prints each tool event as one JSON line until Ctrl-C, then the transcript |
| `mcd run <url> <steps.json>` | runs a steps script |

| option | what it does |
|---|---|
| `--chrome <path>` | the Chrome for Testing binary; defaults to `CHROME_PATH` |
| `--as <actor>` | adds `"as": <actor>` to a call's input when the tool's schema declares that property |
| `--headful` | shows the browser window instead of running headless |
| `--timeout <ms>` | navigation timeout, default 60000 |

Every command prints one JSON transcript on stdout and human progress on
stderr, so `mcd list … > tools.json` keeps the artifact and still shows the run.
The exit code says how it went: **0** when the drive is ok, **1** when a step
failed, **2** when the browser could not be reached or the page has no
`page.webmcp`.

`--as` is how a machine names itself to a product that accepts a machine actor.
It is merged into a call's input only when the tool's parsed schema declares an
`as` property, so a schema with `additionalProperties: false` is never broken by
it, and an `as` already in the input wins.

### A steps script

`mcd run` takes a JSON array of steps and runs them in order:

```json
[
  { "list": true },
  { "call": "item.claim", "input": { "id": "t4" } },
  { "wait": 300 },
  { "expect": "/item/assignee/kind", "equals": "machine" }
]
```

`expect` reads an RFC 6901 JSON pointer of the last call's result and turns the
transcript's `ok` to false on a mismatch, recording what it found instead. A
`call` naming a tool the page does not list is recorded with `"missing": true`
and turns `ok` to false without stopping the run, so one script reports every
gap rather than the first.

There is no settle heuristic: `wait` is a step because how long a page needs
before its tools appear is the product's business, not the driver's.

### From a QA script

The browser shell and the step runner are separate, so a product's QA keeps its
own DOM assertions and screenshots around the same page object:

```js
import { drive, launch } from "model-context-drive";

const session = await launch("http://localhost:3000", { chrome: process.env.CHROME_PATH });
const transcript = await drive(session.webmcp, [{ list: true }, { call: "item.claim", input: { id: "t4" } }], {
  url: session.url,
  browser: session.browser,
  consoleErrors: session.consoleErrors,
  as: "Claude Code",
});
await session.page.screenshot({ path: "after.png" });
await session.close();
```

`drive` only needs `tools()` and `on(event, listener)` — the `WebmcpLike`
interface — so its contract is unit-tested against a stub instead of a browser.

## Recorded runs

Both runs below are `mcd list` and `mcd call` against the same local page on
Chrome for Testing, with `--as "Claude Code"` on the call. The page registers
two tools through `document.modelContext.registerTool` and is served with
`Permissions-Policy: tools=(self)`. Each command was handed its browser with
`--chrome <path>`, left off the lines below for width; `CHROME_PATH` in the
environment does the same job.

### Chrome for Testing 152.0.7977.64

Progress, on stderr:

```console
$ mcd list http://localhost:3999/
mcd list http://localhost:3999/
browser Chrome/152.0.7977.64
2 tools: item.claim, item.list

$ mcd call http://localhost:3999/ item.claim '{"id":"t4"}' --as "Claude Code"
mcd call http://localhost:3999/
browser Chrome/152.0.7977.64
2 tools: item.claim, item.list
call item.claim Completed (3 ms)
```

The transcript of that call, on stdout, in full:

```json
{
  "url": "http://localhost:3999/",
  "browser": "Chrome/152.0.7977.64",
  "tools": [
    {
      "name": "item.claim",
      "description": "Claim an item for a worker.",
      "inputSchema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "id": {
            "type": "string"
          },
          "as": {
            "type": "string"
          }
        },
        "required": [
          "id"
        ]
      },
      "annotations": {
        "readOnly": false,
        "untrustedContent": false
      }
    },
    {
      "name": "item.list",
      "description": "List the items on the board.",
      "inputSchema": {
        "type": "object",
        "additionalProperties": false,
        "properties": {}
      },
      "annotations": {
        "readOnly": true,
        "untrustedContent": false
      }
    }
  ],
  "calls": [
    {
      "tool": "item.claim",
      "input": {
        "id": "t4",
        "as": "Claude Code"
      },
      "status": "Completed",
      "ms": 3,
      "errorText": null,
      "result": {
        "ok": true,
        "item": {
          "id": "t4",
          "title": "Flaky test in the queue",
          "assignee": {
            "kind": "machine",
            "name": "Claude Code"
          }
        }
      }
    }
  ],
  "events": [
    {
      "at": 2,
      "type": "toolinvoked",
      "id": "3E868A5CD37D01F5F98E50B1466709E1",
      "tool": "item.claim",
      "input": {
        "as": "Claude Code",
        "id": "t4"
      }
    },
    {
      "at": 2,
      "type": "toolresponded",
      "id": "3E868A5CD37D01F5F98E50B1466709E1",
      "tool": "item.claim",
      "status": "Completed",
      "output": {
        "content": [
          {
            "type": "text",
            "text": "{\"ok\":true,\"item\":{\"id\":\"t4\",\"title\":\"Flaky test in the queue\",\"assignee\":{\"kind\":\"machine\",\"name\":\"Claude Code\"}}}"
          }
        ]
      },
      "errorText": null
    }
  ],
  "checks": [],
  "consoleErrors": [],
  "ok": true
}
```

Three things in it are worth naming. `inputSchema` is an object even though
Chrome 152 reports it as a JSON string — `parseSchema` normalises it.
`annotations` come back under DevTools' names, `{ readOnly, untrustedContent }`,
not the page's `readOnlyHint`. And `result` is the payload, unwrapped from the
`{ content: [{ text }] }` envelope the raw `toolresponded` event still shows.

### Chrome for Testing 153.0.8010.12

Same page, same two commands:

```console
$ mcd list http://localhost:3999/
mcd list http://localhost:3999/
browser Chrome/153.0.8010.12
2 tools: item.claim, item.list

$ mcd call http://localhost:3999/ item.claim '{"id":"t4"}' --as "Claude Code"
mcd call http://localhost:3999/
browser Chrome/153.0.8010.12
2 tools: item.claim, item.list
call item.claim Completed (3 ms)
```

Its transcript is the one above line for line, with two fields different: the
`browser` string, and the invocation `id` the two events share, which the
browser generates per call.

```diff
-  "browser": "Chrome/152.0.7977.64",
+  "browser": "Chrome/153.0.8010.12",
-      "id": "3E868A5CD37D01F5F98E50B1466709E1",
+      "id": "83C0C7C85C5F60634D52ACE1A0E191ED",
```

Both runs exited 0. Recorded 2026-08-29 with `puppeteer-core` 25.9.0.

## Through chrome-devtools-mcp

The same DevTools domain is reachable from the MCP server a coding agent
already talks to. Start the browser with a debugging port:

```bash
"$CHROME_PATH" --remote-debugging-port=9222 --enable-features=WebMCP http://localhost:3000
```

Then point `chrome-devtools-mcp` at it:

```bash
bunx chrome-devtools-mcp@latest --categoryExperimentalWebmcp --browserUrl http://127.0.0.1:9222
```

`--categoryExperimentalWebmcp` adds two tools to the server's set:
`list_webmcp_tools` and `execute_webmcp_tool`. Both take the `pageId` that
`list_pages` reports, and `execute_webmcp_tool` takes the tool name and its
input.

### Claude Code

```json
{
  "mcpServers": {
    "chrome-devtools": {
      "command": "bunx",
      "args": [
        "chrome-devtools-mcp@latest",
        "--categoryExperimentalWebmcp",
        "--browserUrl",
        "http://127.0.0.1:9222"
      ]
    }
  }
}
```

Put that in `.mcp.json` beside the project, or add it with
`claude mcp add chrome-devtools -- bunx chrome-devtools-mcp@latest --categoryExperimentalWebmcp --browserUrl http://127.0.0.1:9222`.
The browser has to be running with the debugging port before the server starts;
`--browserUrl` attaches, it does not launch.

### The proof

`scripts/devtools-mcp-proof.mjs` runs that whole path once as a runnable
example — it is not part of the suite, because it needs a browser and the
network. It starts Chrome on the port, spawns the server, and drives it over
stdio JSON-RPC: `initialize`, `tools/list`, `list_pages`, `select_page`,
`list_webmcp_tools`, `execute_webmcp_tool`.

```bash
node scripts/devtools-mcp-proof.mjs --url http://localhost:3000 \
  --tool item.claim --input '{"id":"t4","as":"Claude Code"}'
```

`--url` is required; `--chrome` defaults to `CHROME_PATH` and `--port` to 9333,
away from a 9222 already in use, because the script starts a browser of its own.
Leave `--tool` off to stop after listing the page's tools. It prints a summary
on stdout and exits 0 when `ok` is true. Against the same local page as the runs
above:

```json
{
  "ok": true,
  "url": "http://localhost:3999/",
  "browser": "Chrome/152.0.7977.64",
  "server": {
    "name": "chrome_devtools",
    "title": "Chrome DevTools MCP server",
    "version": "1.8.0"
  },
  "pageId": "1",
  "webmcpTools": [
    "execute_webmcp_tool",
    "list_webmcp_tools"
  ],
  "steps": [
    {
      "name": "list_pages",
      "error": null,
      "isError": false,
      "text": "## Pages\n1: mcd fixture (http://localhost:3999/) [selected]"
    },
    {
      "name": "select_page",
      "error": null,
      "isError": false,
      "text": "## Pages\n1: mcd fixture (http://localhost:3999/) [selected]"
    },
    {
      "name": "list_webmcp_tools",
      "error": null,
      "isError": false,
      "text": "## WebMCP tools\nname=\"item.claim\", description=\"Claim an item for a worker.\", inputSchema={\"type\":\"object\",\"additionalProperties\":false,\"properties\":{\"id\":{\"type\":\"string\"},\"as\":{\"type\":\"string\"}},\"required\":[\"id\"]}, annotations={\"readOnly\":false,\"untrustedContent\":false}\nname=\"item.list\", description=\"List the items on the board.\", inputSchema={\"type\":\"object\",\"additionalProperties\":false,\"properties\":{}}, annotations={\"readOnly\":true,\"untrustedContent\":false}"
    },
    {
      "name": "execute_webmcp_tool",
      "error": null,
      "isError": false,
      "text": "{\n  \"status\": \"Completed\",\n  \"output\": {\n    \"content\": [\n      {\n        \"type\": \"text\",\n        \"text\": \"{\\\"ok\\\":true,\\\"item\\\":{\\\"id\\\":\\\"t4\\\",\\\"title\\\":\\\"Flaky test in the queue\\\",\\\"assignee\\\":{\\\"kind\\\":\\\"machine\\\",\\\"name\\\":\\\"Claude Code\\\"}}}\"\n      }\n    ]\n  }\n}"
    }
  ]
}
```

Recorded 2026-08-29 with chrome-devtools-mcp 1.8.0 on Chrome for Testing
152.0.7977.64: 31 server tools, of which those two are the WebMCP ones.
