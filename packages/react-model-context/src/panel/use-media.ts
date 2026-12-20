// Viewport and clock hooks for the panel: media queries through
// `useSyncExternalStore` (false wherever `matchMedia` is missing, so jsdom
// and the server agree with hydration) and a shared ticking clock.
import { useCallback, useMemo, useSyncExternalStore } from "react";

/** Below this width the panel is a bottom sheet; the stylesheet carries the same breakpoint. */
export const NARROW_QUERY = "(max-width: 1199px)";

/** From this height the tool list fits with the console open. */
const TALL_QUERY = "(min-height: 1000px)";

type MediaList = MediaQueryList & {
  addListener?: (listener: () => void) => void;
  removeListener?: (listener: () => void) => void;
};

const query = (q: string): MediaList | null =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? (window.matchMedia(q) as MediaList)
    : null;

/** `matchMedia(q).matches` right now; false without `matchMedia`. */
export const matchesMedia = (q: string): boolean => query(q)?.matches === true;

export function useMediaQuery(q: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const media = query(q);
      if (!media) return () => {};
      if (typeof media.addEventListener === "function") {
        media.addEventListener("change", listener);
        return () => media.removeEventListener("change", listener);
      }
      media.addListener?.(listener);
      return () => media.removeListener?.(listener);
    },
    [q],
  );
  const getSnapshot = useCallback(() => matchesMedia(q), [q]);
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export const useNarrow = (): boolean => useMediaQuery(NARROW_QUERY);

export const useTall = (): boolean => useMediaQuery(TALL_QUERY);

interface Ticker {
  subscribe(listener: () => void): () => void;
  get(): number;
}

const tickers = new Map<number, Ticker>();

/** One shared interval per period; `get()` is the time of the last tick, stable between ticks. */
function ticker(intervalMs: number): Ticker {
  let found = tickers.get(intervalMs);
  if (found) return found;
  const listeners = new Set<() => void>();
  let now = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  found = {
    subscribe(listener) {
      if (listeners.size === 0) {
        now = Date.now();
        timer = setInterval(() => {
          now = Date.now();
          for (const l of [...listeners]) l();
        }, intervalMs);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && timer !== null) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    get: () => now,
  };
  tickers.set(intervalMs, found);
  return found;
}

const noSubscribe = () => () => {};
const zero = () => 0;

/**
 * The current time, re-read every `intervalMs` while `active`. Server render
 * and hydration see 0, and so does an inactive caller; treat 0 as "not yet".
 */
export function useNow(intervalMs: number, active = true): number {
  const source = useMemo(() => ticker(intervalMs), [intervalMs]);
  return useSyncExternalStore(
    active ? source.subscribe : noSubscribe,
    active ? source.get : zero,
    zero,
  );
}
