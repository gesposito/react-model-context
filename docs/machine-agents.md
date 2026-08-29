# Machine agents

A browser agent is one caller of a page's tools. The other is a process outside
the page — a coding agent in a terminal — reaching the open tab through
DevTools. `packages/model-context-drive` makes that path a command, `mcd`, and
its JSON transcript the artifact a QA run keeps.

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
