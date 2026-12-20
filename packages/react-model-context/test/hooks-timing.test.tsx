// Pins of the react-dom behaviour the hooks depend on, run without act() so
// the real scheduler decides the ordering:
// - a default-lane mount has a microtask checkpoint between the layout setup
//   and the passive setup; flushSync and discrete-event mounts do not, so the
//   registry cannot rely on a microtask gap between the two phases;
// - StrictMode runs passive setup -> cleanup -> setup contiguously, and all
//   passive cleanups of a commit run before any passive setup of that commit
//   (the same-commit handoff relies on this);
// - useId() on this react-dom already satisfies the tool-name regex;
// - useSyncExternalStore reads getServerSnapshot during hydration only.
import {
  StrictMode,
  useEffect,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync, version as reactDomVersion } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { TOOL_NAME_PATTERN } from "model-context";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let previousActEnvironment: boolean | undefined;
beforeAll(() => {
  previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
});
afterAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});

function makeLog() {
  const log: string[] = [];
  const push = (entry: string) => {
    log.push(entry);
    queueMicrotask(() => log.push(`  µ(after ${entry})`));
  };
  return { log, push };
}

function Probe({ id, push }: { id: string; push: (entry: string) => void }) {
  useLayoutEffect(() => {
    push(`${id} L-setup`);
    return () => push(`${id} L-cleanup`);
  }, [id, push]);
  useEffect(() => {
    push(`${id} P-setup`);
    return () => push(`${id} P-cleanup`);
  }, [id, push]);
  return <span>{id}</span>;
}

function microtaskBetween(
  log: string[],
  before: string,
  after: string,
): boolean {
  const start = log.indexOf(before);
  const end = log.indexOf(after);
  return (
    start >= 0 &&
    end > start &&
    log.slice(start + 1, end).some((line) => line.startsWith("  µ"))
  );
}

const wrap = (strict: boolean, node: ReactNode) =>
  strict ? <StrictMode>{node}</StrictMode> : node;

describe(`React timing assumptions are verified [react-dom ${reactDomVersion}, no act]`, () => {
  for (const strict of [false, true]) {
    const tag = strict ? "StrictMode" : "plain";

    it(`default lane mount [${tag}]: a microtask runs between layout setup and passive setup`, async () => {
      const { log, push } = makeLog();
      const root = createRoot(document.createElement("div"));
      root.render(wrap(strict, <Probe id="D" push={push} />));
      await sleep(100);
      expect(microtaskBetween(log, "D L-setup", "D P-setup")).toBe(true);
      root.unmount();
      await sleep(20);
    });

    it(`flushSync mount [${tag}]: no microtask between layout setup and passive setup`, async () => {
      const { log, push } = makeLog();
      const root = createRoot(document.createElement("div"));
      flushSync(() => root.render(wrap(strict, <Probe id="S" push={push} />)));
      push("--- flushSync returned ---");
      await sleep(100);
      expect(microtaskBetween(log, "S L-setup", "S P-setup")).toBe(false);
      root.unmount();
      await sleep(20);
    });

    it(`discrete click mount [${tag}]: no microtask between layout setup and passive setup`, async () => {
      const { log, push } = makeLog();
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      function App() {
        const [on, setOn] = useState(false);
        return (
          <div>
            <button type="button" onClick={() => setOn(true)}>
              go
            </button>
            {on && <Probe id="K" push={push} />}
          </div>
        );
      }
      root.render(wrap(strict, <App />));
      await sleep(50);
      log.length = 0;
      host
        .querySelector("button")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      push("--- dispatchEvent returned ---");
      await sleep(100);
      expect(microtaskBetween(log, "K L-setup", "K P-setup")).toBe(false);
      root.unmount();
      await sleep(20);
      host.remove();
    });

    it(`same-commit swap [${tag}]: the outgoing passive cleanup runs before the incoming passive setup`, async () => {
      const { log, push } = makeLog();
      let swap!: () => void;
      function App() {
        const [page, setPage] = useState<"A" | "B">("A");
        swap = () => setPage("B");
        return <Probe id={page} push={push} />;
      }
      const root = createRoot(document.createElement("div"));
      root.render(wrap(strict, <App />));
      await sleep(50);
      log.length = 0;
      swap();
      await sleep(50);
      const cleanup = log.indexOf("A P-cleanup");
      const setup = log.indexOf("B P-setup");
      expect(cleanup).toBeGreaterThanOrEqual(0);
      expect(setup).toBeGreaterThan(cleanup);
      expect(microtaskBetween(log, "A P-cleanup", "B P-setup")).toBe(false);
      root.unmount();
      await sleep(20);
    });
  }

  it("StrictMode mount runs passive setup -> cleanup -> setup with no microtask in between", async () => {
    const { log, push } = makeLog();
    const root = createRoot(document.createElement("div"));
    root.render(
      <StrictMode>
        <Probe id="M" push={push} />
      </StrictMode>,
    );
    await sleep(100);
    const passive = log.filter((line) => line.startsWith("M P-"));
    expect(passive).toEqual(["M P-setup", "M P-cleanup", "M P-setup"]);
    const first = log.indexOf("M P-setup");
    const second = log.indexOf("M P-setup", first + 1);
    expect(
      log.slice(first + 1, second).some((line) => line.startsWith("  µ")),
    ).toBe(false);
    root.unmount();
    await sleep(20);
  });

  it("useId output satisfies the tool-name pattern on this react-dom", async () => {
    const seen: string[] = [];
    function IdProbe() {
      const id = useId();
      seen.push(id);
      return <i>{id}</i>;
    }
    const root = createRoot(document.createElement("div"));
    root.render(
      <>
        <IdProbe />
        <IdProbe />
      </>,
    );
    await sleep(50);
    expect(seen).toHaveLength(2);
    expect(seen.every((id) => TOOL_NAME_PATTERN.test(id))).toBe(true);
    root.unmount();
    await sleep(20);
  });
});

describe(`React timing assumptions are verified: getServerSnapshot [react-dom ${reactDomVersion}]`, () => {
  const subscribe = () => () => {};
  const getSnapshot = () => "client";
  const getServerSnapshot = () => "server";
  function Store({ seen }: { seen: string[] }) {
    const value = useSyncExternalStore(
      subscribe,
      getSnapshot,
      getServerSnapshot,
    );
    seen.push(value);
    return <b>{value}</b>;
  }

  it("createRoot reads getSnapshot on the first render, never getServerSnapshot", async () => {
    const seen: string[] = [];
    const root = createRoot(document.createElement("div"));
    root.render(<Store seen={seen} />);
    await sleep(50);
    expect(seen[0]).toBe("client");
    root.unmount();
    await sleep(20);
  });

  it("hydrateRoot reads getServerSnapshot for the hydration render, then re-renders with getSnapshot", async () => {
    const seen: string[] = [];
    const html = renderToString(<Store seen={[]} />);
    const host = document.createElement("div");
    host.innerHTML = html;
    const root = hydrateRoot(host, <Store seen={seen} />);
    await sleep(50);
    expect(html).toContain("server");
    expect(seen[0]).toBe("server");
    expect(seen[seen.length - 1]).toBe("client");
    root.unmount();
    await sleep(20);
  });
});
