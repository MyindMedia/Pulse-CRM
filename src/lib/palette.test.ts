import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/* A minimal stand-in for React's two hooks the debounce uses, so the hook's
   real timing can be driven with fake timers without a DOM. `render()` runs
   the hook with the latest input; effects (and their cleanups) run after it,
   the way React runs them after commit. */
const rt = vi.hoisted(() => {
  const s = {
    state: [] as unknown[],
    effects: [] as { deps: unknown[]; cleanup?: () => void; fn: () => void | (() => void) }[],
    i: 0,
    e: 0,
    rerender: () => {},
  };
  return s;
});
vi.mock("react", () => ({
  useState: (init: unknown) => {
    const i = rt.i++;
    if (!(i in rt.state)) rt.state[i] = init;
    return [rt.state[i], (v: unknown) => { rt.state[i] = v; rt.rerender(); }];
  },
  useEffect: (fn: () => void | (() => void), deps: unknown[]) => {
    const i = rt.e++;
    const prev = rt.effects[i];
    if (!prev || prev.deps.some((d, k) => !Object.is(d, deps[k]))) {
      rt.effects[i] = { deps, fn, cleanup: prev?.cleanup };
      pending.push(i);
    }
  },
}));
const pending: number[] = [];

import { useDebouncedValue } from "./use-debounced-value";
import {
  PALETTE_DEBOUNCE_MS,
  orderSessions,
  paletteCopy,
  paletteQueryArgs,
  paletteState,
  paletteTerm,
} from "./palette";

function mount<T>(initial: T) {
  rt.state = []; rt.effects = []; pending.length = 0;
  let input = initial;
  let out!: T;
  const render = () => {
    rt.i = 0; rt.e = 0;
    // Test harness, not a component: drives the hook with fake timers.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    out = useDebouncedValue(input, PALETTE_DEBOUNCE_MS);
    for (const i of pending.splice(0)) {
      rt.effects[i].cleanup?.();
      const c = rt.effects[i].fn();
      rt.effects[i].cleanup = typeof c === "function" ? c : undefined;
    }
  };
  rt.rerender = render;
  render();
  return { value: () => out, set: (v: T) => { input = v; render(); } };
}

describe("debounce: the search is sent 250 ms after the last keystroke", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is 250 ms", () => expect(PALETTE_DEBOUNCE_MS).toBe(250));

  it("holds the old value until the typing pauses for 250 ms", () => {
    const h = mount("");
    h.set("sk");
    expect(h.value()).toBe("");
    vi.advanceTimersByTime(249);
    expect(h.value()).toBe("");
    vi.advanceTimersByTime(1);
    expect(h.value()).toBe("sk");
  });

  it("a burst of keystrokes settles once, on the last value", () => {
    const h = mount("");
    const seen: string[] = [];
    for (const v of ["sk", "sky", "skyl", "skyli"]) {
      h.set(v);
      vi.advanceTimersByTime(100); // under 250 ms between keys: never fires mid-burst
      seen.push(h.value());
    }
    expect(seen).toEqual(["", "", "", ""]);
    vi.advanceTimersByTime(150);
    expect(h.value()).toBe("skyli");
  });

  it("a keystroke restarts the wait", () => {
    const h = mount("");
    h.set("sk");
    vi.advanceTimersByTime(200);
    h.set("sky");
    vi.advanceTimersByTime(200); // 400 ms since the first key, 200 since the last
    expect(h.value()).toBe("");
    vi.advanceTimersByTime(50);
    expect(h.value()).toBe("sky");
  });
});

describe("when a search runs", () => {
  it("needs two characters after trim", () => {
    expect(paletteTerm("s")).toBe("");
    expect(paletteTerm("  s  ")).toBe("");
    expect(paletteTerm(" sk ")).toBe("sk");
  });

  it("is skipped while the palette is closed, the input is empty, or the debounce is pending", () => {
    expect(paletteQueryArgs(false, "sky", "sky")).toBe("skip"); // closed
    expect(paletteQueryArgs(true, "", "")).toBe("skip"); // empty
    expect(paletteQueryArgs(true, "sky", "sk")).toBe("skip"); // still debouncing
    expect(paletteQueryArgs(true, "", "sky")).toBe("skip"); // cleared: the stale term must not fire
    expect(paletteQueryArgs(true, "sky", "sky")).toEqual({ q: "sky" });
  });
});

describe("which state the palette shows", () => {
  const some = { clients: [{}], sessions: [], invoices: [], songs: [] };
  const none = { clients: [], sessions: [], invoices: [], songs: [] };

  it("idle under two characters: actions and navigation only", () => {
    expect(paletteState({ typed: "", settled: "", result: undefined })).toBe("idle");
  });
  it("searching while the debounce is pending, or while the query is in flight, never 'none'", () => {
    expect(paletteState({ typed: "sky", settled: "sk", result: none })).toBe("searching");
    expect(paletteState({ typed: "sky", settled: "sky", result: undefined })).toBe("searching");
  });
  it("none only after a finished search with no hits", () => {
    expect(paletteState({ typed: "sky", settled: "sky", result: none })).toBe("none");
  });
  it("results when anything came back", () => {
    expect(paletteState({ typed: "sky", settled: "sky", result: some })).toBe("results");
  });
});

describe("copy: the promise matches what the person can search", () => {
  it("names invoices only with invoices.read", () => {
    const yes = paletteCopy(true);
    const no = paletteCopy(false);
    expect(yes.well).toBe("Search clients, sessions, invoices");
    expect(yes.topbarLabel).toBe("Search clients, sessions, and invoices");
    expect(yes.placeholder).toBe("Search clients, sessions, invoices, or jump to a screen…");
    expect(yes.noResults).toBe("No clients, sessions, or invoices match.");
    expect(no.well).toBe("Search clients, sessions");
    expect(no.topbarLabel).toBe("Search clients, sessions");
    expect(no.placeholder).toBe("Search clients, sessions, or jump to a screen…");
    expect(no.noResults).toBe("No clients or sessions match.");
    expect(JSON.stringify(no).toLowerCase()).not.toContain("invoice");
  });
});

describe("session order", () => {
  it("upcoming soonest first, then the most recent past", () => {
    const now = 1000;
    const rows = [{ startTime: 400, id: "past-old" }, { startTime: 2000, id: "later" }, { startTime: 900, id: "past-new" }, { startTime: 1500, id: "soon" }];
    expect(orderSessions(rows, now).map((r) => r.id)).toEqual(["soon", "later", "past-new", "past-old"]);
  });
});
