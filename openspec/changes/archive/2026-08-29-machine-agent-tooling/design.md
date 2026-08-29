## Context

See proposal.md - Why. `page.webmcp` (Puppeteer 25.9 on Chrome 151+) exposes `tools()` (descriptors with `execute(input)`), and events `toolsadded`, `toolsremoved`, `toolinvoked`, `toolresponded`; Chrome 152 returns `inputSchema` as a JSON string and tool outputs as strings; the prototype's probes unwrapped both. `chrome-devtools-mcp` builds on the same CDP domain and needs the browser launched with `--remote-debugging-port`.

## Goals / Non-Goals

**Goals:**
- One driver whose contract is unit-tested without a browser, used by the demo's QA and by a person from the terminal.
- A documented recipe for `chrome-devtools-mcp` and Claude Code.

**Non-Goals:**
- Screenshots, DOM reads and settle heuristics (they stay in each product's QA script, which imports the driver and adds them).

## Decisions

- **Package, not scripts**: `packages/model-context-drive` (private, `"bin": { "mcd": "./bin/mcd.mjs" }`), so the demo repo installs it like the other packages (tarball) and its `qa-drivers` change does not copy code. Alternative: a `scripts/` folder - rejected because two repos need it.
- **`drive(webmcp, steps, options)` is the unit**: pure over a `WebmcpLike` interface (`tools()`, `on(event, fn)`, each tool with `execute(input)`), returns the transcript; `launch(url, options)` wraps `puppeteer-core` (`executablePath` from `--chrome`/`CHROME_PATH`, `--enable-features=WebMCP`, fresh user data dir, 1440×900) and hands `page.webmcp` to `drive`. Tests stub `WebmcpLike`.
- **Unwrap** once, in `unwrapResult`: JSON string → object; `{ content: [{ text }] }` → parsed text; pass-through otherwise.
- **Steps JSON**: `[{ "list": true }, { "call": "item.claim", "input": {...} }, { "wait": 300 }, { "expect": "/item/assignee/kind", "equals": "machine" }]`.
- **Actor**: `--as` merges `{ as }` into a call's input only when the tool's parsed schema declares an `as` property, so a schema with `additionalProperties: false` is never broken by it.
- **Docs** in `docs/machine-agents.md`; the stdio proof script is kept verbatim from the prototype with paths as flags.

### Exports

| Export | Kind | Package |
| --- | --- | --- |
| `drive(webmcp, steps, options?)` | function → `Transcript` | `model-context-drive` |
| `launch(url, options)` | function → `{ page, webmcp, close() }` | `model-context-drive` |
| `unwrapResult(raw)` | function | `model-context-drive` |
| `Transcript`, `Step`, `WebmcpLike`, `DriveOptions` | types | `model-context-drive` |
| `mcd` | bin (`list`, `call`, `watch`, `run`) | `model-context-drive` |

## Risks / Trade-offs

- [`page.webmcp` API changes across Puppeteer versions] → pin `puppeteer-core` 25.9.x; the `WebmcpLike` interface is the only surface used.
- [Chrome for Testing not installed] → exit 2 with the download hint (`bunx @puppeteer/browsers install chrome@152`).
- [`as` added to a tool that rejects unknown properties] → only added when the schema declares `as`.

## Migration Plan

Greenfield. The demo repo's QA scripts import `drive` and `launch` and keep their DOM assertions.
