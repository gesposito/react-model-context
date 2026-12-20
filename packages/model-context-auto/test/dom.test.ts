// The DOM helpers on their own, without React: accessible names, the opt-out
// and sensitivity checks, the name slugs and the event synthesis. React's own
// value tracker is reproduced here (an own `value` property on the element, as
// react-dom installs one) so the native-setter path is checked for what it is
// there to do.
import { afterEach, describe, expect, it } from "vitest";
import {
  MARKUP_ATTRIBUTES,
  capitalize,
  doubleClick,
  eligible,
  isIgnored,
  isSensitive,
  isShown,
  markerOf,
  nameOf,
  overridesOf,
  pressKey,
  setValue,
  singular,
  slug,
  textOf,
  tick,
  until,
} from "../src/dom";

const html = (markup: string): HTMLElement => {
  document.body.innerHTML = markup;
  return document.body;
};

const one = <T extends Element>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`no element matches ${selector}`);
  return found;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("nameOf: accessible names", () => {
  it("prefers aria-label over everything else", () => {
    html(
      '<button id="b" aria-label="Clear completed" title="t">Other text</button>',
    );
    expect(nameOf(one("#b"))).toBe("Clear completed");
  });

  it("joins the text of every aria-labelledby target", () => {
    html(
      '<span id="one">Clear</span><span id="two">completed</span><button id="b" aria-labelledby="one two">x</button>',
    );
    expect(nameOf(one("#b"))).toBe("Clear completed");
  });

  it("reads a label[for] pointing at the element, escaping the id", () => {
    html(
      '<label for="toggle.all">Toggle All Input</label><input id="toggle.all" type="checkbox" />',
    );
    expect(nameOf(one("#toggle\\.all"))).toBe("Toggle All Input");
  });

  it("falls back to the element's own text for a non-field", () => {
    html("<button>  Clear   completed </button>");
    expect(nameOf(one("button"))).toBe("Clear completed");
  });

  it("uses the placeholder of a field, never its text", () => {
    html('<input id="entry" placeholder="What needs to be done?" />');
    expect(nameOf(one("#entry"))).toBe("What needs to be done?");
  });

  it("falls back to title, name and id, in that order, and is empty for nothing", () => {
    html(
      '<input id="a" title="Title" name="named" /><input id="b" name="named" /><input id="c" /><input />',
    );
    expect(nameOf(one("#a"))).toBe("Title");
    expect(nameOf(one("#b"))).toBe("named");
    expect(nameOf(one("#c"))).toBe("c");
    expect(nameOf(document.querySelectorAll("input")[3]!)).toBe("");
    expect(nameOf(null)).toBe("");
  });
});

describe("isSensitive: password-like fields", () => {
  it("catches type=password, credential autocompletes and password-like names", () => {
    html(`
      <input id="pw" type="password" />
      <input id="cc" autocomplete="cc-number" />
      <input id="otp" autocomplete="one-time-code" />
      <input id="secret" name="api_secret" />
      <input id="token" aria-label="Access token" />
      <input id="pin" placeholder="PIN" />
      <input id="iban" name="iban" />
      <input id="plain" placeholder="What needs to be done?" />
    `);
    for (const id of ["pw", "cc", "otp", "secret", "token", "pin", "iban"]) {
      expect(isSensitive(one(`#${id}`)), `#${id} should be sensitive`).toBe(
        true,
      );
    }
    expect(isSensitive(one("#plain"))).toBe(false);
    expect(isSensitive(null)).toBe(false);
  });
});

describe("isIgnored and isShown", () => {
  it('treats an element inside data-webmcp="ignore" as opted out', () => {
    html(
      '<div data-webmcp="ignore"><button id="inside">In</button></div><button id="outside">Out</button>',
    );
    expect(isIgnored(one("#inside"))).toBe(true);
    expect(isIgnored(one("#outside"))).toBe(false);
    expect(isIgnored(null)).toBe(false);
  });

  it("is shown only when connected, not hidden, not disabled and not opted out", () => {
    html(`
      <button id="plain">Plain</button>
      <div hidden><button id="hidden">Hidden</button></div>
      <button id="disabled" disabled>Disabled</button>
      <div data-webmcp="ignore"><button id="ignored">Ignored</button></div>
    `);
    expect(isShown(one("#plain"))).toBe(true);
    expect(isShown(one("#hidden"))).toBe(false);
    expect(isShown(one("#disabled"))).toBe(false);
    expect(isShown(one("#ignored"))).toBe(false);
    expect(isShown(document.createElement("button"))).toBe(false);
    expect(isShown(null)).toBe(false);
  });
});

describe('Opt-out with data-webmcp="ignore"', () => {
  it("lets the nearest marker win, so derive re-includes inside an ignored subtree", () => {
    html(`
      <div data-webmcp="ignore">
        <button id="inside">In</button>
        <div data-webmcp="derive"><button id="derived">Derived</button></div>
      </div>
      <button id="outside">Out</button>
    `);
    expect(markerOf(one("#inside"))).toBe("ignore");
    expect(markerOf(one("#derived"))).toBe("derive");
    expect(markerOf(one("#outside"))).toBeNull();

    expect(eligible(one("#inside"))).toBe(false);
    expect(eligible(one("#derived"))).toBe(true);
    expect(eligible(one("#outside"))).toBe(true);
    expect(isIgnored(one("#derived"))).toBe(false);
    expect(isShown(one("#derived"))).toBe(true);
  });

  it("takes only what carries the derive marker in opt-in mode", () => {
    html(`
      <div data-webmcp="derive">
        <button id="inside">In</button>
        <div data-webmcp="ignore"><button id="ignored">Ignored</button></div>
      </div>
      <button id="unmarked">Unmarked</button>
    `);
    expect(eligible(one("#inside"), "opt-in")).toBe(true);
    expect(eligible(one("#ignored"), "opt-in")).toBe(false);
    expect(eligible(one("#unmarked"), "opt-in")).toBe(false);
    expect(isIgnored(one("#unmarked"), "opt-in")).toBe(true);
    expect(isShown(one("#unmarked"), "opt-in")).toBe(false);
    // The same page in the default mode derives from all three.
    expect(eligible(one("#unmarked"))).toBe(true);
    expect(eligible(null, "opt-in")).toBe(false);
  });
});

describe("Controls of a declarative tool form are left to the browser", () => {
  it("keeps every element of a form[toolname] out, marked or not, in both modes", () => {
    html(`
      <form toolname="sprint.start" data-webmcp="derive">
        <input id="field" type="text" />
        <button id="submit" type="submit">Start</button>
      </form>
      <form><button id="plain">Plain</button></form>
    `);
    for (const mode of ["opt-out", "opt-in"] as const) {
      expect(eligible(one("#field"), mode), `#field in ${mode}`).toBe(false);
      expect(eligible(one("#submit"), mode), `#submit in ${mode}`).toBe(false);
      expect(isIgnored(one("#field"), mode), `#field in ${mode}`).toBe(true);
    }
    expect(eligible(one("#plain"))).toBe(true);
  });
});

describe("Markup overrides annotations and sensitivity", () => {
  it("reads the name, the item noun, the description and the annotation off an element", () => {
    html(`
      <ul id="list" data-webmcp-item="note"></ul>
      <button
        id="named"
        data-webmcp-name="archive_done"
        data-webmcp-description="Archive every completed todo"
        data-webmcp-consequential="false"
      >Clear completed</button>
      <button id="bare">Bare</button>
      <button id="odd" data-webmcp-consequential="maybe">Odd</button>
    `);
    expect(overridesOf(one("#named"))).toEqual({
      name: "archive_done",
      item: null,
      description: "Archive every completed todo",
      consequential: false,
      sensitive: false,
    });
    expect(overridesOf(one("#list")).item).toBe("note");
    expect(overridesOf(one("#bare"))).toEqual({
      name: null,
      item: null,
      description: null,
      consequential: null,
      sensitive: false,
    });
    // Only "true" and "false" are an annotation; anything else leaves the default.
    expect(overridesOf(one("#odd")).consequential).toBeNull();
    expect(overridesOf(null).sensitive).toBe(false);
    expect(MARKUP_ATTRIBUTES).toContain("data-webmcp-sensitive");
  });

  it("treats a field marked data-webmcp-sensitive as sensitive, whatever it is called", () => {
    html(
      '<input id="note" type="text" placeholder="What needs to be done?" data-webmcp-sensitive />',
    );
    expect(isSensitive(one("#note"))).toBe(true);
    expect(overridesOf(one("#note")).sensitive).toBe(true);

    one("#note").removeAttribute("data-webmcp-sensitive");
    expect(isSensitive(one("#note"))).toBe(false);
  });
});

describe("slug, singular, capitalize and textOf", () => {
  it("makes a lower-case snake_case identifier of at most 40 characters", () => {
    expect(slug("Clear completed")).toBe("clear_completed");
    expect(slug("WebMCP on · 21 tools")).toBe("webmcp_on_21_tools");
    expect(slug("  --Page 1 of 5--  ")).toBe("page_1_of_5");
    expect(slug("a".repeat(60))).toHaveLength(40);
    expect(slug(null)).toBe("");
  });

  it("singularises a plural prop name and leaves the others alone", () => {
    expect(singular("todos")).toBe("todo");
    expect(singular("entries")).toBe("entry");
    expect(singular("status")).toBe("status");
    expect(singular("progress")).toBe("progress");
    expect(singular("item")).toBe("item");
  });

  it("capitalises a field name and collapses element text", () => {
    expect(capitalize("title")).toBe("Title");
    html("<li>  Buy \n milk </li>");
    expect(textOf(one("li"))).toBe("Buy milk");
    expect(textOf(null)).toBe("");
  });
});

describe("event synthesis", () => {
  it("writes past React's value tracker and fires input", () => {
    html('<input id="entry" />');
    const field = one<HTMLInputElement>("#entry");
    // react-dom installs an own `value` accessor whose setter records what it
    // saw; a value it already knows produces no change event.
    let tracked = "";
    Object.defineProperty(field, "value", {
      configurable: true,
      get: () => tracked,
      set: (next: string) => {
        tracked = next;
      },
    });
    const nativeValue = (): string =>
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.get!.call(field) as string;
    const events: string[] = [];
    field.addEventListener("input", () =>
      events.push(`input:${nativeValue()}`),
    );

    setValue(field, "Buy milk");
    // The write went past the tracker, which is what makes React read the field.
    expect(events).toEqual(["input:Buy milk"]);
    expect(tracked).toBe("");
  });

  it("uses the element's own setter when the prototype has none", () => {
    html('<textarea id="area"></textarea>');
    const area = one<HTMLTextAreaElement>("#area");
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!;
    Object.defineProperty(HTMLTextAreaElement.prototype, "value", {
      configurable: true,
      writable: true,
      value: "",
    });
    try {
      setValue(area, "note");
      expect(area.value).toBe("note");
    } finally {
      Object.defineProperty(HTMLTextAreaElement.prototype, "value", descriptor);
    }
  });

  it("dispatches a bubbling Enter keydown and a double click", () => {
    html('<div id="host"><button id="b">B</button></div>');
    const keys: string[] = [];
    let doubles = 0;
    one("#host").addEventListener("keydown", (event) =>
      keys.push((event as KeyboardEvent).key),
    );
    one("#host").addEventListener("dblclick", () => (doubles += 1));

    expect(pressKey(one("#b"), "Enter")).toBe(true);
    expect(pressKey(one("#b"), "Escape")).toBe(true);
    expect(keys).toEqual(["Enter", "Escape"]);
    expect(doubleClick(one("#b"))).toBe(true);
    expect(doubles).toBe(1);
  });

  it("reports a handler that called preventDefault", () => {
    html('<button id="b">B</button>');
    one("#b").addEventListener("keydown", (event) => event.preventDefault());
    expect(pressKey(one("#b"), "Enter")).toBe(false);
  });
});

describe("until and tick", () => {
  it("resolves with the first truthy value the predicate returns", async () => {
    let calls = 0;
    await expect(
      until(() => {
        calls += 1;
        return calls >= 3 ? "ready" : null;
      }, 1000),
    ).resolves.toBe("ready");
    expect(calls).toBe(3);
  });

  it("resolves with null once the timeout elapses", async () => {
    await expect(until(() => false, 20)).resolves.toBeNull();
  });

  it("tick waits a macrotask", async () => {
    const order: string[] = [];
    void Promise.resolve().then(() => order.push("microtask"));
    setTimeout(() => order.push("macrotask"), 0);
    await tick();
    expect(order).toEqual(["microtask", "macrotask"]);
  });
});
