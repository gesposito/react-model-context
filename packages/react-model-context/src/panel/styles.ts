// The panel's stylesheet, rendered into its shadow root, under `rmc-`
// prefixed classes and `--rmc-*` custom properties. Light
// defaults live on `:host`, a `prefers-color-scheme: dark` block redefines
// them, and the theme prop sets inline properties on the host, which win
// over both. The host itself is reset with `all: initial` (custom properties
// survive that, so a theme value may reference the page's own variables)
// and positioned by inline style, which page stylesheets cannot beat.

/** Tag name of the host element the panel mounts; one per <AgentPanel>. */
export const HOST_TAG = "rmc-agent-panel";

/** The host's box: a full-viewport fixed layer that passes pointer events through; the panel and the tab opt back in. */
export const hostStyle = (zIndex: number): string =>
  `position:fixed;inset:0;z-index:${zIndex};display:block;margin:0;padding:0;border:0;width:auto;height:auto;` +
  "max-width:none;max-height:none;overflow:hidden;pointer-events:none;transform:none;opacity:1;visibility:visible";

export const STYLE = `
:host {
  all: initial;
  --rmc-bg: #f4f4f1;
  --rmc-surface: #ffffff;
  --rmc-ink: #1f201c;
  --rmc-muted: #6f7269;
  --rmc-line: #d8d9d1;
  --rmc-accent: #1e6b4b;
  --rmc-agent: #c9287a;
  --rmc-danger: #b5321f;
  --rmc-info: #2557c7;
  --rmc-font: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --rmc-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  --rmc-font-display: var(--rmc-font);
  --rmc-radius: 6px;
  --rmc-bg-2: color-mix(in srgb, var(--rmc-bg) 95%, var(--rmc-ink));
  --rmc-ink-2: color-mix(in srgb, var(--rmc-ink) 82%, var(--rmc-bg));
  --rmc-line-2: color-mix(in srgb, var(--rmc-line) 87%, var(--rmc-ink));
  --rmc-accent-ink: color-mix(in srgb, var(--rmc-accent) 72%, black);
  --rmc-agent-ink: color-mix(in srgb, var(--rmc-agent) 76%, black);
  --rmc-agent-tint: color-mix(in srgb, var(--rmc-agent) 12%, var(--rmc-surface));
  --rmc-info-tint: color-mix(in srgb, var(--rmc-info) 14%, var(--rmc-surface));
  --rmc-danger-tint: color-mix(in srgb, var(--rmc-danger) 14%, var(--rmc-surface));
  --rmc-shadow: 0 0 0 1px rgba(0, 0, 0, 0.06), 0 30px 60px -20px rgba(0, 0, 0, 0.45), 0 10px 24px -14px rgba(0, 0, 0, 0.3);
  --rmc-width: 372px;
  --rmc-top: 0px;
  --rmc-bottom: 0px;
  --rmc-sheet-height: min(72vh, 680px);
  --rmc-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :host {
    --rmc-bg: #191a1d;
    --rmc-surface: #232428;
    --rmc-ink: #ececea;
    --rmc-muted: #9b9c95;
    --rmc-line: #34363c;
    --rmc-accent: #4cc38a;
    --rmc-agent: #ea5ea3;
    --rmc-danger: #f0705d;
    --rmc-info: #7aa5f5;
    --rmc-bg-2: color-mix(in srgb, var(--rmc-bg) 92%, var(--rmc-ink));
    --rmc-ink-2: color-mix(in srgb, var(--rmc-ink) 80%, var(--rmc-bg));
    --rmc-line-2: color-mix(in srgb, var(--rmc-line) 80%, var(--rmc-ink));
    --rmc-accent-ink: color-mix(in srgb, var(--rmc-accent) 70%, white);
    --rmc-agent-ink: color-mix(in srgb, var(--rmc-agent) 70%, white);
    --rmc-agent-tint: color-mix(in srgb, var(--rmc-agent) 18%, var(--rmc-surface));
    --rmc-info-tint: color-mix(in srgb, var(--rmc-info) 20%, var(--rmc-surface));
    --rmc-danger-tint: color-mix(in srgb, var(--rmc-danger) 20%, var(--rmc-surface));
    --rmc-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5), 0 30px 60px -20px rgba(0, 0, 0, 0.8);
    --rmc-scheme: dark;
  }
}

*, *::before, *::after { box-sizing: border-box; }

/* Page rules that match the host element itself (a universal selector) beat
   \`:host\` and would inherit into the tree; the reset is repeated here, out
   of the page's reach, and the wanted values follow. */
.rmc-root {
  all: initial;
  display: block;
  box-sizing: border-box;
  position: absolute;
  inset: 0;
  pointer-events: none;
  color-scheme: var(--rmc-scheme);
  font-family: var(--rmc-font);
  font-size: 14px;
  line-height: 1.4;
  color: var(--rmc-ink);
  -webkit-font-smoothing: antialiased;
}

button, input, select, textarea { font: inherit; color: inherit; margin: 0; }
button { cursor: pointer; }
svg { display: block; }
b { font-weight: 600; }
h3, ul, p { margin: 0; padding: 0; }
.rmc-num { font-variant-numeric: tabular-nums; }
:focus-visible { outline: 2px solid var(--rmc-info); outline-offset: 2px; }
.rmc-btn-primary:focus-visible { outline-color: var(--rmc-accent); }

/* ---------- the edge tab ---------- */

.rmc-tab {
  position: absolute;
  top: calc(var(--rmc-top) + 14px);
  right: 0;
  width: 44px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--rmc-line);
  border-right: 0;
  border-radius: 10px 0 0 10px;
  background: var(--rmc-bg);
  color: var(--rmc-agent);
  box-shadow: 0 6px 18px -8px rgba(0, 0, 0, 0.35);
  pointer-events: auto;
  transition: right 240ms cubic-bezier(0.2, 0.7, 0.2, 1), left 240ms cubic-bezier(0.2, 0.7, 0.2, 1), bottom 240ms cubic-bezier(0.2, 0.7, 0.2, 1);
}

.rmc-tab:hover { background: var(--rmc-surface); }
.rmc-root[data-open] .rmc-tab { right: min(var(--rmc-width), 100vw); }
.rmc-root[data-placement="left"] .rmc-tab {
  right: auto;
  left: 0;
  border-right: 1px solid var(--rmc-line);
  border-left: 0;
  border-radius: 0 10px 10px 0;
}
.rmc-root[data-placement="left"][data-open] .rmc-tab { left: min(var(--rmc-width), 100vw); }

.rmc-tab-count {
  position: absolute;
  top: -7px;
  left: -7px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--rmc-agent);
  color: #fff;
  font-family: var(--rmc-mono);
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  text-align: center;
  animation: rmc-pop 320ms ease-out;
}
.rmc-root[data-placement="left"] .rmc-tab-count { left: auto; right: -7px; }

@keyframes rmc-pop {
  0% { transform: scale(1); }
  40% { transform: scale(1.35); }
  100% { transform: scale(1); }
}

/* ---------- the panel ---------- */

/* Closed, the panel is slid out of view and takes no pointer events: below
   1200px its box would otherwise still cover the bottom band the sheet is
   translated by. Visibility follows the slide (hidden once it ends). */
.rmc-panel {
  position: absolute;
  top: var(--rmc-top);
  bottom: var(--rmc-bottom);
  right: 0;
  width: var(--rmc-width);
  max-width: 100vw;
  display: flex;
  flex-direction: column;
  background: var(--rmc-bg);
  border-left: 1px solid var(--rmc-line);
  box-shadow: var(--rmc-shadow);
  overflow: hidden;
  min-height: 0;
  pointer-events: none;
  visibility: hidden;
  opacity: 0;
  transform: translateX(100%);
  transition: transform 240ms cubic-bezier(0.2, 0.7, 0.2, 1), opacity 240ms ease-out, visibility 0s linear 240ms;
}
.rmc-root[data-open] .rmc-panel { pointer-events: auto; visibility: visible; opacity: 1; transform: translateX(0); transition-delay: 0s; }
.rmc-root[data-placement="left"] .rmc-panel {
  right: auto;
  left: 0;
  border-left: 0;
  border-right: 1px solid var(--rmc-line);
  transform: translateX(-100%);
}
.rmc-root[data-placement="left"][data-open] .rmc-panel { transform: translateX(0); }
.rmc-root:not([data-ready]) .rmc-panel, .rmc-root:not([data-ready]) .rmc-tab { transition: none; }

.rmc-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  outline: none;
}

.rmc-section { padding: 14px 20px; }
.rmc-section + .rmc-section { border-top: 1px solid var(--rmc-line); }

/* ---------- head ---------- */

.rmc-title-row { display: flex; align-items: center; gap: 8px; }

.rmc-title {
  font-family: var(--rmc-font-display);
  font-weight: 700;
  font-size: 17px;
  line-height: 1.15;
  color: var(--rmc-ink);
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.rmc-title svg { color: var(--rmc-agent); flex: none; }

.rmc-kbd {
  margin-left: auto;
  font-family: var(--rmc-mono);
  font-size: 10.5px;
  color: var(--rmc-muted);
  border: 1px solid var(--rmc-line-2);
  border-radius: 4px;
  padding: 1px 5px;
  white-space: nowrap;
}

.rmc-collapse {
  flex: none;
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: var(--rmc-radius);
  background: transparent;
  color: var(--rmc-muted);
}
.rmc-collapse:hover { background: var(--rmc-bg-2); color: var(--rmc-ink); }
.rmc-kbd + .rmc-collapse { margin-left: 0; }
.rmc-title + .rmc-collapse { margin-left: auto; }

.rmc-meta { display: flex; align-items: baseline; gap: 14px; margin-top: 8px; }

.rmc-big {
  font-family: var(--rmc-mono);
  font-size: 26px;
  font-weight: 500;
  line-height: 1;
  color: var(--rmc-ink);
  display: flex;
  align-items: baseline;
  gap: 6px;
  white-space: nowrap;
}
.rmc-big small { font-size: 12.5px; color: var(--rmc-muted); font-family: var(--rmc-font); font-weight: 500; }
.rmc-big-num { display: inline-block; animation: rmc-fade-in 300ms ease-out; }

@keyframes rmc-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.rmc-client {
  margin-left: auto;
  max-width: 200px;
  font-family: var(--rmc-mono);
  font-size: 11px;
  color: var(--rmc-muted);
  text-align: right;
  line-height: 1.5;
}
.rmc-client b { color: var(--rmc-ink-2); font-weight: 500; }

.rmc-budget { margin-top: 10px; }
.rmc-budget-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--rmc-muted);
  margin-bottom: 6px;
}
.rmc-budget-row b { color: var(--rmc-ink); font-weight: 600; font-family: var(--rmc-mono); font-size: 12.5px; }

.rmc-ticks { position: relative; height: 5px; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 3px; }
.rmc-tick { justify-self: end; width: 1px; height: 5px; background: var(--rmc-accent-ink); }
.rmc-tick-rust { background: var(--rmc-danger); }
.rmc-segs { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 3px; }
.rmc-seg { height: 7px; border-radius: 2px; background: var(--rmc-line-2); }
.rmc-seg-on { background: var(--rmc-accent); }
.rmc-seg-last { background: var(--rmc-agent); animation: rmc-seg-pop 200ms ease-out; }

@keyframes rmc-seg-pop {
  0% { transform: scale(1); }
  50% { transform: scale(1.3); }
  100% { transform: scale(1); }
}

.rmc-caption { margin-top: 6px; font-size: 12px; color: var(--rmc-muted); }
.rmc-provenance {
  margin-top: 2px;
  font-family: var(--rmc-mono);
  font-size: 11px;
  color: var(--rmc-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ---------- tools ---------- */

.rmc-tools-section { position: relative; padding: 4px 20px 8px; overflow-y: auto; min-height: 96px; flex: 1; }
.rmc-tools { list-style: none; margin: 0; padding: 0; }

.rmc-more {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 34px;
  margin-top: -34px;
  border: 0;
  padding: 10px 0 0;
  background: linear-gradient(to bottom, transparent 0%, var(--rmc-bg) 45%);
  font-family: var(--rmc-mono);
  font-size: 11px;
  color: var(--rmc-info);
}

.rmc-scope {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0 4px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--rmc-muted);
}
.rmc-scope:first-child { margin-top: 4px; }
.rmc-scope-line { flex: 1; height: 1px; background: var(--rmc-line); }
.rmc-scope-meta { text-transform: none; letter-spacing: 0; font-family: var(--rmc-mono); font-weight: 400; color: var(--rmc-muted); }
.rmc-scope-fresh {
  text-transform: none;
  letter-spacing: 0;
  font-weight: 600;
  color: var(--rmc-info);
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.rmc-scope-fresh::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--rmc-info); }
.rmc-scope-off { color: var(--rmc-line-2); }
.rmc-scope-note { padding: 2px 2px 6px; font-size: 11.5px; font-style: italic; color: var(--rmc-muted); }

.rmc-tool {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 26px;
  padding: 0 8px 0 10px;
  border-radius: var(--rmc-radius);
  background: var(--rmc-surface);
  border: 1px solid var(--rmc-line);
  margin-bottom: 3px;
  animation: rmc-slide-in 200ms ease-out;
  min-width: 0;
}

@keyframes rmc-slide-in {
  from { transform: translateY(4px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}

.rmc-tool-name {
  font-family: var(--rmc-mono);
  font-size: 12.5px;
  color: var(--rmc-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rmc-tool-name em { font-style: normal; color: var(--rmc-muted); }
.rmc-badges { margin-left: auto; display: flex; gap: 4px; flex: none; }

.rmc-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 18px;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  border: 1px solid transparent;
  white-space: nowrap;
}
.rmc-badge-ro { color: var(--rmc-muted); border-color: var(--rmc-line-2); }
.rmc-badge-ask { color: var(--rmc-ink); background: var(--rmc-bg-2); }
.rmc-badge-danger { color: var(--rmc-danger); background: var(--rmc-danger-tint); }
.rmc-badge-form { color: var(--rmc-info); background: var(--rmc-info-tint); }
.rmc-badge-consequential { color: var(--rmc-danger); border-color: var(--rmc-danger-tint); }
.rmc-badge-tag {
  color: var(--rmc-info);
  border-color: var(--rmc-info);
  background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--rmc-info) 10%, transparent) 0 3px, transparent 3px 6px);
}

.rmc-tool-new { border-color: var(--rmc-info); box-shadow: 0 0 0 3px color-mix(in srgb, var(--rmc-info) 12%, transparent); }
.rmc-tool-now { border-color: var(--rmc-agent); background: var(--rmc-agent-tint); }
.rmc-tool-now .rmc-tool-name { color: var(--rmc-agent-ink); }
.rmc-tool-now .rmc-tool-name em { color: var(--rmc-agent); }
.rmc-live-dur { font-family: var(--rmc-mono); font-size: 11.5px; color: var(--rmc-agent-ink); }

.rmc-tool-off {
  background: transparent;
  border-style: dashed;
  border-color: var(--rmc-line-2);
  color: var(--rmc-line-2);
  animation: none;
}
.rmc-tool-off .rmc-tool-name, .rmc-tool-off .rmc-tool-name em { color: var(--rmc-line-2); }
.rmc-tool-off .rmc-badge { opacity: 0.55; }
.rmc-tool-blocked { border-style: dashed; border-color: var(--rmc-danger); }
.rmc-why { margin-left: auto; font-size: 11px; color: var(--rmc-muted); font-style: italic; white-space: nowrap; }

/* ---------- activity ---------- */

.rmc-activity { flex: none; max-height: 136px; overflow-y: auto; padding-top: 10px; padding-bottom: 10px; }
.rmc-activity-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; }
.rmc-activity-title { font-family: var(--rmc-font-display); font-weight: 700; font-size: 13px; color: var(--rmc-ink); }
.rmc-presence {
  margin-left: auto;
  font-family: var(--rmc-mono);
  font-size: 11px;
  color: var(--rmc-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.rmc-presence[data-status="working"] { color: var(--rmc-agent-ink); }
.rmc-activity-list { list-style: none; margin: 0; padding: 0; }
.rmc-act { display: flex; align-items: center; gap: 8px; height: 22px; font-size: 12px; min-width: 0; }
.rmc-act-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--rmc-line-2); }
.rmc-act[data-status="ok"] .rmc-act-dot { background: var(--rmc-accent); }
.rmc-act[data-status="error"] .rmc-act-dot { background: var(--rmc-danger); }
.rmc-act[data-status="running"] .rmc-act-dot { background: var(--rmc-agent); animation: rmc-pulse 1s ease-in-out infinite; }
.rmc-act-tool { font-family: var(--rmc-mono); font-size: 12px; color: var(--rmc-ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rmc-act-tool em { font-style: normal; color: var(--rmc-muted); }
.rmc-act-out { margin-left: auto; flex: none; font-family: var(--rmc-mono); font-size: 11px; color: var(--rmc-muted); }
.rmc-act[data-status="error"] .rmc-act-out { color: var(--rmc-danger); }

@keyframes rmc-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

/* ---------- console ---------- */

.rmc-console { margin-top: auto; background: var(--rmc-bg-2); flex: none; padding: 12px 20px; }
.rmc-console-open { padding-bottom: 14px; }
.rmc-console-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  border: 0;
  padding: 0;
  background: transparent;
  text-align: left;
  color: var(--rmc-ink);
}
.rmc-console-title-wrap { display: grid; gap: 2px; min-width: 0; }
.rmc-console-title { font-family: var(--rmc-font-display); font-weight: 700; font-size: 15px; line-height: 1.15; }
.rmc-console-chevron { flex: none; color: var(--rmc-muted); }
.rmc-sub { font-size: 12px; color: var(--rmc-muted); }
.rmc-console-form { display: grid; gap: 8px; margin-top: 10px; }
.rmc-console-form[hidden] { display: none; }
.rmc-console-select {
  height: 32px;
  padding: 0 10px;
  background: var(--rmc-surface);
  border: 1px solid var(--rmc-line-2);
  border-radius: var(--rmc-radius);
  font-family: var(--rmc-mono);
  font-size: 12.5px;
  width: 100%;
}
.rmc-console-args {
  padding: 8px 10px;
  background: var(--rmc-surface);
  border: 1px solid var(--rmc-line-2);
  border-radius: var(--rmc-radius);
  font-family: var(--rmc-mono);
  font-size: 12px;
  line-height: 1.5;
  color: var(--rmc-ink-2);
  min-height: 48px;
  white-space: pre-wrap;
  resize: vertical;
  width: 100%;
}
.rmc-console-actions { display: flex; align-items: center; gap: 10px; min-width: 0; }
.rmc-console-result {
  font-family: var(--rmc-mono);
  font-size: 11.5px;
  color: var(--rmc-accent-ink);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rmc-console-result-err { color: var(--rmc-danger); }

.rmc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border-radius: calc(var(--rmc-radius) + 4px);
  border: 1.5px solid var(--rmc-ink);
  background: var(--rmc-ink);
  color: var(--rmc-bg);
  font-weight: 600;
  font-size: 13px;
  white-space: nowrap;
}
.rmc-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.rmc-btn-ghost { background: transparent; color: var(--rmc-ink); }

/* ---------- below 1200px: a bottom sheet ---------- */

@media (max-width: 1199px) {
  .rmc-panel, .rmc-root[data-placement="left"] .rmc-panel {
    top: auto;
    bottom: var(--rmc-bottom);
    left: 0;
    right: 0;
    width: auto;
    max-width: none;
    height: var(--rmc-sheet-height);
    border-left: 0;
    border-right: 0;
    border-top: 1px solid var(--rmc-line);
    border-radius: 14px 14px 0 0;
    transform: translateY(100%);
  }
  .rmc-root[data-open] .rmc-panel, .rmc-root[data-placement="left"][data-open] .rmc-panel { transform: translateY(0); }
  .rmc-tab, .rmc-root[data-placement="left"] .rmc-tab {
    top: auto;
    bottom: calc(var(--rmc-bottom) + 14px);
    right: 14px;
    left: auto;
    width: 48px;
    border: 1px solid var(--rmc-line);
    border-radius: 12px;
  }
  .rmc-root[data-open] .rmc-tab, .rmc-root[data-placement="left"][data-open] .rmc-tab {
    right: 14px;
    left: auto;
    bottom: calc(var(--rmc-bottom) + var(--rmc-sheet-height) + 10px);
  }
  .rmc-root[data-placement="left"] .rmc-tab-count { left: -7px; right: auto; }
}

/* ---------- motion ---------- */

@media (prefers-reduced-motion: reduce) {
  .rmc-panel, .rmc-tab { transition: none; }
  .rmc-big-num, .rmc-tab-count, .rmc-seg-last, .rmc-tool, .rmc-act-dot { animation: none; }
}
`;
