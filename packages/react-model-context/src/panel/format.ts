// Small formatters for the panel: durations, relative times and the split of
// a dotted tool name into its muted namespace and its method.

const pad = (n: number): string => String(n).padStart(2, "0");

/** `14:02` */
const clock = (epochMs: number): string => {
  const d = new Date(epochMs);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** `18 ms`, `4.1 s`, `1:05` */
export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** `12 s ago` for the first minute, then the clock time. */
export function relative(epochMs: number, now: number): string {
  const s = Math.max(0, Math.round((now - epochMs) / 1000));
  if (s < 60) return `${s} s ago`;
  return clock(epochMs);
}

/** Shortens a text for a single line. */
export function ellipsis(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Splits `app.add_item` into the namespace (`app.`) and the method (`add_item`); a name without a dot is all method. */
export function splitToolName(name: string): {
  namespace: string;
  method: string;
} {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return { namespace: "", method: name };
  return { namespace: name.slice(0, dot + 1), method: name.slice(dot + 1) };
}
