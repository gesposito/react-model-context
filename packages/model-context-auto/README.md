# model-context-auto

Derives a WebMCP tool set from what a React page renders: the engine, the status
HUD and the standalone script-tag bundle. Built on
[`model-context`](../model-context), the framework-free core.

## Standalone bundle and bookmarklet

The deriver as a classic script for a page you cannot edit. React is not bundled:
it reads the page's own React through react-dom's fiber and props expandos.
`bun run build` (or `bun run build:standalone` alone) writes
`dist/standalone.global.js`, a minified IIFE with no imports; the demo site
serves it as https://webmcp.withreact.com/auto.js.

```html
<script src="https://webmcp.withreact.com/auto.js" data-prefix="todo_"></script>
```

Options are data attributes on the script tag, read from
`document.currentScript` (absent when the code runs from DevTools, so every
option has a default):

| Attribute | Value | Default |
| --- | --- | --- |
| `data-prefix` | prepended to every tool name | none |
| `data-discover` | `lists`, or `controls` to skip the list and keep the controls around it | `lists` |
| `data-root` | CSS selector of the subtree to derive from, resolved once at injection time | the document |
| `data-hud` | `off` skips the status panel | on |

The bookmarklet is the same script loaded on demand:

```
javascript:void((d=>{const s=d.createElement('script');s.src='https://webmcp.withreact.com/auto.js?'+Date.now();d.head.append(s)})(document))
```

On load the script creates its own registry on `document.modelContext`, starts
the deriver once per page (a second injection is a no-op that counts itself) and
mounts a status panel in the bottom-right corner: a `<rmc-auto-hud>` host with a
shadow root and its own styles, showing the detected client, the live tool count
and one line per tool. Without `document.modelContext` the panel and a console
warning say that WebMCP is not enabled in this browser (Chrome 152+ with
`chrome://flags/#enable-webmcp-testing`, or an origin-trial token) and nothing is
registered. `window.__webmcpAuto` exposes
`{ alive, reinjections, version, tools(), stop(), registry }`; `stop()` removes
the panel, releases every derived tool and disposes the registry.

## License

MIT — see [LICENSE](LICENSE).
