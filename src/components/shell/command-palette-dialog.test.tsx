import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "convex/server";

/* Server-render the palette body against fixture query answers. Proves the
   idle, searching, no-results, error and results states render and say the
   right things, that invoices never appear for someone without invoices.read,
   and that no search query is requested until it is time. It is not a browser
   check; the keyboard and the debounce timing are covered in palette.test.ts. */
const h = vi.hoisted(() => ({
  calls: [] as { name: string; args: unknown }[],
  answers: {} as Record<string, unknown>,
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: never, args: unknown) => {
    const name = getFunctionName(ref);
    h.calls.push({ name, args });
    return args === "skip" ? undefined : h.answers[name];
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/roster" }));

import { PaletteBody, ResultGroups, SearchBoundary, type ServerResult } from "./command-palette-dialog";
import { paletteCopy } from "@/lib/palette";
import { NAV } from "@/lib/nav";

const none: ServerResult = { clients: [], sessions: [], invoices: [], songs: [] };
const full: ServerResult = {
  clients: [{ _id: "a1", name: "Skyline Rae", type: "artist" }],
  sessions: [{ _id: "s1", title: "Vocal tracking", clientName: "Skyline Rae", startTime: 1_800_000_000_000, status: "confirmed" }],
  invoices: [{ _id: "i1", number: "INV-0042", clientName: "Skyline Rae", status: "sent", amountCents: 42_000 }],
  songs: [{ _id: "g1", title: "Skyfall Demo", stage: "demo" }],
};

const base = (over: Partial<Parameters<typeof PaletteBody>[0]> = {}) => ({
  query: "", setQuery: () => {}, typed: "", settled: "", open: true,
  copy: paletteCopy(true), invoices: true,
  quickActions: [], navItems: NAV.slice(0, 2),
  onGo: () => {}, here: () => ({ pathname: "/roster", search: "" }),
  ...over,
});
const html = (props: Parameters<typeof PaletteBody>[0]) => renderToStaticMarkup(createElement(PaletteBody, props));

beforeEach(() => {
  h.calls.length = 0;
  for (const k of Object.keys(h.answers)) delete h.answers[k];
});

describe("palette states", () => {
  it("empty query: navigation shows, no result groups, no search query is requested", () => {
    const out = html(base());
    expect(out).toContain("Navigate");
    expect(out).not.toContain("Searching");
    expect(out).not.toContain("match.");
    expect(out).not.toContain("Clients");
    expect(h.calls.filter((c) => c.name === "search:commandPalette")).toEqual([]);
  });

  it("one character is still the empty-query chrome, not a search", () => {
    const out = html(base({ query: "s" }));
    expect(out).not.toContain("Searching");
    expect(h.calls.filter((c) => c.name === "search:commandPalette")).toEqual([]);
  });

  it("while the debounce is pending: 'Searching…', no query sent, and never 'no results'", () => {
    const out = html(base({ query: "sky", typed: "sky", settled: "" }));
    expect(out).toContain("Searching…");
    expect(out).not.toContain("Nothing matches that.");
    expect(out).not.toMatch(/No clients/);
    expect(h.calls.map((c) => c.args)).toContain("skip");
    expect(h.calls.some((c) => c.name === "search:commandPalette" && c.args !== "skip")).toBe(false);
  });

  it("in flight (debounced, no answer yet): 'Searching…' and the query is requested once with the term", () => {
    const out = html(base({ query: "sky", typed: "sky", settled: "sky" }));
    expect(out).toContain("Searching…");
    expect(out).not.toContain("Nothing matches that.");
    expect(h.calls.filter((c) => c.name === "search:commandPalette")).toEqual([
      { name: "search:commandPalette", args: { q: "sky" } },
    ]);
  });

  it("a closed palette sends nothing", () => {
    html(base({ query: "sky", typed: "sky", settled: "sky", open: false }));
    expect(h.calls.every((c) => c.args === "skip")).toBe(true);
  });

  it("no results: the owner's copy names invoices", () => {
    h.answers["search:commandPalette"] = none;
    const out = html(base({ query: "zzz", typed: "zzz", settled: "zzz" }));
    expect(out).toContain("No clients, sessions, or invoices match.");
    expect(out).not.toContain("Searching");
    expect(out).not.toContain("Nothing matches that.");
  });

  it("no results: someone without invoices.read is never told about invoices", () => {
    h.answers["search:commandPalette"] = none;
    const out = html(base({ query: "zzz", typed: "zzz", settled: "zzz", copy: paletteCopy(false), invoices: false }));
    expect(out).toContain("No clients or sessions match.");
    expect(out.toLowerCase()).not.toContain("invoice");
  });

  it("results: groups in order Clients, Sessions, Invoices, Songs, then actions and navigation", () => {
    h.answers["search:commandPalette"] = full;
    const out = html(base({ query: "sky", typed: "sky", settled: "sky" }));
    const at = (s: string) => out.indexOf(s);
    const order = ["Clients", "Sessions", "Invoices", "Songs", "Navigate"].map(at);
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(out).toContain("Skyline Rae");
    expect(out).toContain("INV-0042");
    expect(out).toContain("$420");
    expect(out).toContain("Vocal tracking");
  });

  it("results: no Invoices heading, number or amount for someone without invoices.read, even if one arrived", () => {
    h.answers["search:commandPalette"] = full;
    const out = html(base({ query: "sky", typed: "sky", settled: "sky", copy: paletteCopy(false), invoices: false }));
    expect(out).not.toContain("Invoices");
    expect(out).not.toContain("INV-0042");
    expect(out).not.toContain("$420");
    expect(out).toContain("Skyline Rae");
  });

  it("the placeholder is the role-aware copy", () => {
    expect(html(base())).toContain('placeholder="Search clients, sessions, invoices, or jump to a screen…"');
    expect(html(base({ copy: paletteCopy(false) }))).toContain('placeholder="Search clients, sessions, or jump to a screen…"');
  });

  it("ResultGroups renders each state directly", () => {
    const p = { typed: "sky", settled: "sky", copy: paletteCopy(true), invoices: true, onGo: () => {}, here: () => ({ pathname: "/", search: "" }) };
    expect(renderToStaticMarkup(createElement(ResultGroups, { ...p, result: undefined }))).toContain("Searching…");
    expect(renderToStaticMarkup(createElement(ResultGroups, { ...p, result: none }))).toContain("No clients, sessions, or invoices match.");
    expect(renderToStaticMarkup(createElement(ResultGroups, { ...p, typed: "", settled: "", result: undefined }))).toBe("");
  });

});

describe("a failed search", () => {
  it("shows one line and does not take the dialog down", () => {
    expect(SearchBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    const b = new SearchBoundary({ children: "child" });
    b.state = { failed: true };
    const out = renderToStaticMarkup(b.render() as never);
    expect(out).toContain("Search could not run. Try again.");
    expect(out).toContain('role="alert"');
    const ok = new SearchBoundary({ children: "child" });
    expect(ok.render()).toBe("child");
  });
});

describe("source guards", () => {
  const dialog = readFileSync(new URL("./command-palette-dialog.tsx", import.meta.url), "utf8");
  const host = readFileSync(new URL("./command-palette.tsx", import.meta.url), "utf8");

  it("no longer reads the whole roster or song picker", () => {
    expect(dialog).not.toMatch(/artists\.roster|songs\.picker/);
  });

  it("the palette is still loaded on first open, not statically", () => {
    expect(host).toMatch(/dynamic\(\(\) => import\("\.\/command-palette-dialog"\)/);
    expect(host).not.toMatch(/^import .* from "\.\/command-palette-dialog"/m);
  });

  it("the boot skeleton and the top bar take their copy from the same place", () => {
    const boot = readFileSync(new URL("./boot-chassis.tsx", import.meta.url), "utf8");
    const top = readFileSync(new URL("./topbar.tsx", import.meta.url), "utf8");
    expect(boot).not.toContain("sessions, invoices");
    expect(top).not.toContain("sessions, invoices");
    expect(top).toContain("paletteCopy");
  });
});
