// The provider surface: which registry a tree gets, and the two pieces of a
// tool call only React can supply (a promise that resolves after the next
// commit, and the record of which elements the call touched). The tools here
// are acquired straight from the registry through `useHost()`, so the provider
// is under test on its own, without the hook layer above it.
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  StrictMode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { renderToString } from "react-dom/server";
import { createRegistry, type Registry } from "model-context";
import {
  createFakeModelContext,
  type FakeModelContext,
} from "model-context/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDefaultRegistry,
  joinToolName,
  ModelContextProvider,
  useHost,
  useRegistry,
  useTouched,
} from "../src/context";

const microtasks = async (count = 8): Promise<void> => {
  for (let i = 0; i < count; i += 1) await Promise.resolve();
};

/** The React extras a hook-registered tool receives; the provider supplies all three. */
interface HostExtras {
  invocationId: string;
  commit(): Promise<void>;
  touched(ids: readonly string[]): void;
}

/**
 * Registers `name` for the lifetime of the component through the nearest host,
 * the way the hooks do: acquire in a passive effect, release in its cleanup,
 * and an `execute` that reads the latest committed closure.
 */
function useHostTool(
  name: string,
  execute: (extras: HostExtras) => unknown,
): void {
  const host = useHost();
  const latest = useRef(execute);
  useLayoutEffect(() => {
    latest.current = execute;
  });
  useEffect(() => {
    const handle = host.registry.acquire({
      name,
      description: "placeholder description",
      execute: () => {
        const invocationId = host.nextInvocationId();
        return latest.current({
          invocationId,
          commit: () => host.commit(),
          touched: (ids) =>
            host.touched({
              tool: name,
              invocationId,
              ids: [...ids],
              at: Date.now(),
            }),
        });
      },
    });
    return () => handle.release();
  }, [host, name]);
}

describe("react-provider", () => {
  let fake: FakeModelContext;
  let uninstall: (() => void) | null = null;

  const settle = () => act(async () => fake.settle());

  beforeEach(() => {
    fake = createFakeModelContext({ preset: "chrome152" });
  });

  afterEach(() => {
    cleanup();
    uninstall?.();
    uninstall = null;
  });

  describe("Provider supplies a registry", () => {
    it("registers on an injected fake and not on document.modelContext", async () => {
      const onDocument = createFakeModelContext({ preset: "chrome152" });
      uninstall = onDocument.install();
      const Tool = () => {
        useHostTool("placeholder_injected", () => "ok");
        return null;
      };
      render(
        <ModelContextProvider modelContext={fake.modelContext}>
          <Tool />
        </ModelContextProvider>,
      );
      await settle();
      expect(fake.calls.register.map((call) => call.name)).toEqual([
        "placeholder_injected",
      ]);
      expect(onDocument.calls.register).toEqual([]);
    });

    it("shares the registry it is given", () => {
      const registry = createRegistry({ modelContext: fake.modelContext });
      let seen: Registry | null = null;
      const Probe = () => {
        seen = useRegistry();
        return null;
      };
      render(
        <ModelContextProvider registry={registry}>
          <Probe />
        </ModelContextProvider>,
      );
      expect(seen).toBe(registry);
      registry.dispose();
    });

    it("keeps the registry it created when dev, warn or activity change", () => {
      const seen: Registry[] = [];
      const Probe = () => {
        seen.push(useRegistry());
        return null;
      };
      const tree = (dev: boolean) => (
        <ModelContextProvider
          modelContext={fake.modelContext}
          dev={dev}
          warn={() => {}}
          activity={{ maxEntries: 5 }}
        >
          <Probe />
        </ModelContextProvider>
      );
      const view = render(tree(true));
      view.rerender(tree(false));
      expect(seen).toHaveLength(2);
      expect(seen[0]).toBe(seen[1]);
      seen[0]?.dispose();
    });
  });

  describe("Hooks work without a provider", () => {
    it("uses the module-default registry over document.modelContext and commits after a macrotask", async () => {
      uninstall = fake.install();
      let commitResolved = false;
      const Bare = () => {
        useHostTool("placeholder_no_provider", async (extras) => {
          await extras.commit();
          commitResolved = true;
          return "ok";
        });
        return <span data-testid="bare">bare</span>;
      };
      const view = render(
        <StrictMode>
          <Bare />
        </StrictMode>,
      );
      await settle();
      expect(fake.calls.register.map((call) => call.name)).toEqual([
        "placeholder_no_provider",
      ]);
      expect(
        getDefaultRegistry()
          .getSnapshot()
          .map((entry) => entry.name),
      ).toContain("placeholder_no_provider");

      let result: unknown;
      await act(async () => {
        result = await fake.executeTool("placeholder_no_provider");
      });
      expect(result).toBe("ok");
      expect(commitResolved).toBe(true);

      view.unmount();
      await settle();
      expect(
        getDefaultRegistry()
          .getSnapshot()
          .map((entry) => entry.name),
      ).not.toContain("placeholder_no_provider");
    });
  });

  describe("ctx.commit resolves after the next commit", () => {
    it("shows the updated state in the DOM before the tool returns", async () => {
      const Counter = () => {
        const [count, setCount] = useState(0);
        useHostTool("placeholder_commit", async (extras) => {
          setCount((value) => value + 1);
          await extras.commit();
          return (
            document.querySelector("[data-testid='count']")?.textContent ?? ""
          );
        });
        return <span data-testid="count">{count}</span>;
      };
      render(
        <ModelContextProvider modelContext={fake.modelContext}>
          <Counter />
        </ModelContextProvider>,
      );
      await settle();
      // The call needs a React commit to finish and act flushes that commit
      // when its scope exits, so the result is awaited in a second scope.
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("placeholder_commit");
        await microtasks();
      });
      let result: unknown;
      await act(async () => {
        result = await call;
      });
      expect(result).toBe("1");
      expect(screen.getByTestId("count").textContent).toBe("1");
    });

    it("resolves when the tool's own owner unmounts, then the abort lands", async () => {
      const Remover = ({ remove }: { remove: () => void }) => {
        useHostTool("placeholder_self_remove", async (extras) => {
          remove();
          await extras.commit();
          return "done";
        });
        return <span>tool</span>;
      };
      const Owner = () => {
        const [shown, setShown] = useState(true);
        return shown ? (
          <Remover remove={() => setShown(false)} />
        ) : (
          <span>gone</span>
        );
      };
      render(
        <ModelContextProvider modelContext={fake.modelContext}>
          <Owner />
        </ModelContextProvider>,
      );
      await settle();
      expect(fake.calls.abort).toHaveLength(0);

      // The call starts inside one act scope and needs a React commit to
      // finish; act flushes that commit when the scope exits, so the result is
      // awaited in a second scope.
      let call!: Promise<unknown>;
      await act(async () => {
        call = fake.executeTool("placeholder_self_remove");
        await microtasks();
      });
      expect(screen.getByText("gone")).toBeTruthy();
      await act(async () => {
        await expect(call).resolves.toBe("done");
        await fake.settle();
      });
      expect(fake.calls.abort).toHaveLength(1);
      expect(fake.tools()).toEqual([]);
    });
  });

  describe("Touched markers", () => {
    it("publishes the marker of the last call and reads null before any call", async () => {
      const Highlight = () => {
        const marker = useTouched();
        useHostTool("placeholder_touch", (extras) => {
          extras.touched(["n1"]);
          return extras.invocationId;
        });
        return (
          <span data-testid="touched">
            {marker ? `${marker.tool}:${marker.ids.join(",")}` : "none"}
          </span>
        );
      };
      const tree = (
        <ModelContextProvider modelContext={fake.modelContext}>
          <Highlight />
        </ModelContextProvider>
      );
      expect(renderToString(tree)).toContain(">none<");

      render(tree);
      await settle();
      expect(screen.getByTestId("touched").textContent).toBe("none");
      await act(async () => {
        await fake.executeTool("placeholder_touch");
      });
      expect(screen.getByTestId("touched").textContent).toBe(
        "placeholder_touch:n1",
      );
    });
  });

  describe("Invocation ids", () => {
    it("gives every call a unique inv_<n>", async () => {
      const Probe = () => {
        useHostTool("placeholder_invocations", (extras) => extras.invocationId);
        return null;
      };
      render(
        <ModelContextProvider modelContext={fake.modelContext}>
          <Probe />
        </ModelContextProvider>,
      );
      await settle();
      const ids: unknown[] = [];
      await act(async () => {
        ids.push(await fake.executeTool("placeholder_invocations"));
        ids.push(await fake.executeTool("placeholder_invocations"));
      });
      expect(ids[0]).toMatch(/^inv_\d+$/);
      expect(ids[1]).toMatch(/^inv_\d+$/);
      expect(ids[0]).not.toBe(ids[1]);
    });
  });

  describe("Provider does not dispose a registry it created", () => {
    it("releases the holder on unmount and leaves the registry running", async () => {
      let registry!: Registry;
      const Probe = ({ children }: { children?: ReactNode }) => {
        registry = useRegistry();
        return <>{children}</>;
      };
      const Tool = () => {
        useHostTool("placeholder_unmount", () => "ok");
        return null;
      };
      const view = render(
        <ModelContextProvider modelContext={fake.modelContext}>
          <Probe>
            <Tool />
          </Probe>
        </ModelContextProvider>,
      );
      await settle();
      const dispose = vi.spyOn(registry, "dispose");

      view.unmount();
      await settle();
      expect(dispose).not.toHaveBeenCalled();
      expect(fake.calls.abort.map((call) => call.name)).toEqual([
        "placeholder_unmount",
      ]);
      expect(fake.tools()).toEqual([]);

      const handle = registry.acquire({
        name: "placeholder_after",
        description: "placeholder",
        execute: () => "ok",
      });
      await settle();
      expect(fake.tools().map((tool) => tool.name)).toEqual([
        "placeholder_after",
      ]);
      handle.release();
      await settle();
      registry.dispose();
    });

    it("leaves no timer behind: the support poll stops when the last caller withdraws", () => {
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
      });
      try {
        let checks = 0;
        const absent = () => {
          checks += 1;
          return undefined;
        };
        const Watcher = () => {
          const { support } = useRegistry();
          useEffect(() => support.start(), [support]);
          return null;
        };
        const view = render(
          <ModelContextProvider modelContext={absent}>
            <Watcher />
          </ModelContextProvider>,
        );
        const afterMount = checks;
        expect(afterMount).toBeGreaterThan(0);
        vi.advanceTimersByTime(1500);
        expect(checks).toBeGreaterThan(afterMount);

        const beforeUnmount = checks;
        view.unmount();
        vi.advanceTimersByTime(5000);
        expect(checks).toBe(beforeUnmount);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("joinToolName", () => {
    it("joins with a dot unless the prefix already ends in a separator", () => {
      expect(joinToolName("", "add")).toBe("add");
      expect(joinToolName("board", "")).toBe("board");
      expect(joinToolName("board", "add")).toBe("board.add");
      expect(joinToolName("board.", "add")).toBe("board.add");
      expect(joinToolName("board_", "add")).toBe("board_add");
      expect(joinToolName("board-", "add")).toBe("board-add");
    });
  });
});
