# model-context-drive

Reaches a page's WebMCP tools from **outside** the tab, the way a coding agent in
a terminal does: Puppeteer's `page.webmcp` over the DevTools protocol, on a
Chrome for Testing launched with `--enable-features=WebMCP`.

The package is private — it is the QA and demo driver for this monorepo, not a
runtime dependency of a page.

```bash
export CHROME_PATH="…/Google Chrome for Testing"
mcd list  http://localhost:3000
mcd call  http://localhost:3000 item.claim '{"id":"t4"}' --as "Claude Code"
mcd watch http://localhost:3000
mcd run   http://localhost:3000 steps.json
```

Every command prints one JSON **transcript** on stdout and human progress on
stderr, and exits 0 when the drive is ok, 1 when a step failed, 2 when the
browser could not be reached.

```jsonc
{
  "url": "http://localhost:3000",
  "browser": "Chrome/152.0.0.0",
  "tools": [{ "name": "item.claim", "description": "…", "inputSchema": {}, "annotations": {} }],
  "calls": [{ "tool": "item.claim", "input": {}, "status": "success", "ms": 41, "errorText": null, "result": {} }],
  "events": [{ "at": 812, "type": "toolinvoked", "tool": "item.claim" }],
  "checks": [{ "pointer": "/item/assignee/kind", "equals": "machine", "actual": "machine", "ok": true }],
  "consoleErrors": [],
  "ok": true
}
```

## A steps script

`mcd run` takes a JSON array of steps and runs them in order:

```json
[
  { "list": true },
  { "call": "item.claim", "input": { "id": "t4" } },
  { "wait": 300 },
  { "expect": "/item/assignee/kind", "equals": "machine" }
]
```

`expect` reads a JSON pointer of the last call's result. A `call` naming a tool
the page does not list is recorded with `"missing": true` and turns the
transcript's `ok` to false without stopping the run.

## From a script

The browser shell and the step runner are separate, so a QA script can keep the
page object and add its own DOM assertions:

```js
import { drive, launch } from "model-context-drive";

const session = await launch("http://localhost:3000", { chrome: process.env.CHROME_PATH });
const transcript = await drive(session.webmcp, [{ list: true }, { call: "item.claim", input: { id: "t4" } }], {
  url: session.url,
  browser: session.browser,
  as: "Claude Code",
});
const chip = await session.page.$eval(".worker.is-machine", (el) => el.textContent);
await session.close();
```

`drive` only needs `tools()` and `on(event, listener)`, so it is unit-tested
against a stub instead of a browser.

## Setup and the chrome-devtools-mcp route

`docs/machine-agents.md` in the repository root covers installing Chrome for
Testing, the `chrome-devtools-mcp --categoryExperimentalWebmcp` recipe and the
Claude Code MCP config.

## License

MIT — see [LICENSE](LICENSE).
