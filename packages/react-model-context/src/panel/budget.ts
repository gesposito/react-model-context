// The tool-set change budget as the registry counts it, with a record of
// what each change touched. The registry observes the tool set a macrotask
// after each registration or abort and does not notify on the count alone,
// so this hook re-reads `registry.budget` shortly after every registry
// notification and once a second as a backstop. A change is attributed to
// the catalog group of the names that entered or left the tool set since
// the previous change (`mount` for the first, `tools` when several groups or
// none are involved).
import { useEffect, useRef, useState } from "react";
import type { ChangeBudget, Registry } from "model-context";

export interface BudgetEvent {
  n: number;
  at: number;
  cause: string;
}

export interface BudgetView {
  budget: ChangeBudget;
  events: BudgetEvent[];
}

/** Statuses under which a name is part of the tool set the host observes. */
const IN_TOOL_SET = new Set(["pending", "registered"]);

/** The registry counts a change a macrotask after the registration; the read waits that out. */
const READ_DELAY_MS = 30;

/** `groupOf` is read at attribution time, so a catalog rebuilt on render keeps the event log. */
export function useChangeBudget(
  registry: Registry,
  groupOf: (name: string) => string | undefined,
): BudgetView {
  const [view, setView] = useState<BudgetView>(() => ({
    budget: registry.budget,
    events: [],
  }));
  const groupOfRef = useRef(groupOf);
  useEffect(() => {
    groupOfRef.current = groupOf;
  }, [groupOf]);

  useEffect(() => {
    let last = registry.budget.changes;
    let events: BudgetEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const inToolSet = (): Set<string> =>
      new Set(
        registry
          .getSnapshot()
          .filter((entry) => IN_TOOL_SET.has(entry.status))
          .map((entry) => entry.name),
      );
    let names = inToolSet();
    const touched = new Set<string>();

    const diff = () => {
      const next = inToolSet();
      for (const name of next) if (!names.has(name)) touched.add(name);
      for (const name of names) if (!next.has(name)) touched.add(name);
      names = next;
    };

    const cause = (n: number): string => {
      if (n === 1) return "mount";
      const groups = new Set<string>();
      for (const name of touched) groups.add(groupOfRef.current(name) ?? "");
      return groups.size === 1 ? [...groups][0] || "tools" : "tools";
    };

    const read = () => {
      const budget = registry.budget;
      if (budget.changes > last) {
        for (let n = last + 1; n <= budget.changes; n += 1) {
          events = [...events, { n, at: Date.now(), cause: cause(n) }];
        }
        touched.clear();
        last = budget.changes;
        setView({ budget, events });
      } else {
        setView((current) =>
          current.budget.changes === budget.changes &&
          current.budget.descriptorBytes === budget.descriptorBytes
            ? current
            : { budget, events },
        );
      }
    };
    const schedule = () => {
      diff();
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(read, READ_DELAY_MS);
    };
    const unsubscribe = registry.subscribe(schedule);
    const interval = setInterval(read, 1000);
    read();
    return () => {
      unsubscribe();
      clearInterval(interval);
      if (timer !== null) clearTimeout(timer);
    };
  }, [registry]);

  return view;
}

/** `mount · group a · group b ×2` */
export function summarizeCauses(events: readonly BudgetEvent[]): string {
  const parts: string[] = [];
  let lastCause: string | null = null;
  let count = 0;
  const flush = () => {
    if (lastCause === null) return;
    parts.push(count > 1 ? `${lastCause} ×${count}` : lastCause);
  };
  for (const event of events) {
    if (event.cause === lastCause) {
      count += 1;
      continue;
    }
    flush();
    lastCause = event.cause;
    count = 1;
  }
  flush();
  return parts.join(" · ");
}
