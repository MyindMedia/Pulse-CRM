/** @vitest-environment happy-dom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName } from "convex/server";

/* Exercises real cmdk: the highlighted row and Enter navigation. The other
   palette tests only server-render markup, which is why B1 (Enter opening a
   fuzzy-matched Navigate item) slipped through. */

const h = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  onGo: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: never, args: unknown) => (args === "skip" ? undefined : h.answers[getFunctionName(ref)]),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/roster" }));

import { PaletteBody, type ServerResult } from "./command-palette-dialog";
import { paletteCopy, SERVER_ROW } from "@/lib/palette";
import { NAV } from "@/lib/nav";

const zebulon: ServerResult = {
  clients: [{ _id: "a-quasar", name: "Zebulon Quasar", type: "artist" }],
  sessions: [],
  invoices: [],
  songs: [],
};

function selectedValue() {
  return document.querySelector<HTMLElement>("[cmdk-item][data-selected='true']")?.getAttribute("data-value") ??
    document.querySelector<HTMLElement>("[data-selected='true']")?.getAttribute("data-value") ??
    null;
}

describe("cmdk selection and Enter", () => {
  let root: Root;
  let node: HTMLDivElement;

  beforeEach(() => {
    h.onGo.mockReset();
    for (const k of Object.keys(h.answers)) delete h.answers[k];
    node = document.createElement("div");
    document.body.appendChild(node);
    root = createRoot(node);
  });
  afterEach(() => {
    act(() => root.unmount());
    node.remove();
  });

  function render(over: Partial<Parameters<typeof PaletteBody>[0]> = {}) {
    const props: Parameters<typeof PaletteBody>[0] = {
      query: "Quasar",
      setQuery: () => {},
      typed: "Quasar",
      settled: "Quasar",
      open: true,
      copy: paletteCopy(true),
      invoices: true,
      quickActions: [],
      navItems: NAV,
      onGo: h.onGo,
      here: () => ({ pathname: "/roster", search: "" }),
      ...over,
    };
    act(() => {
      root.render(createElement(PaletteBody, props));
    });
  }

  function enter() {
    const input = node.querySelector("input");
    expect(input).toBeTruthy();
    act(() => {
      input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
  }

  it("highlights the first client when results land, not a fuzzy-matched Navigate row, and Enter goes to that client", () => {
    // Results have not arrived yet: Navigate descriptions used to steal the
    // highlight ("Quasar" → Inventory). With label-only matching, Inventory
    // is not a candidate at all.
    render();
    expect(node.textContent).toContain("Searching…");
    expect(selectedValue() ?? "").not.toMatch(/Inventory/i);

    h.answers["search:commandPalette"] = zebulon;
    render();

    expect(node.textContent).toContain("Zebulon Quasar");
    expect(selectedValue()).toBe(`${SERVER_ROW}client:a-quasar`);
    expect(selectedValue() ?? "").not.toMatch(/Inventory|Media library|Payroll|Finished mixes/i);

    enter();
    expect(h.onGo).toHaveBeenCalledTimes(1);
    expect(h.onGo).toHaveBeenCalledWith("/roster/a-quasar");
  });

  it.each([
    ["Vexley", "Yolanda Vexley", "a-vexley", /Media library/i],
    ["Smithson", "Ada Smithson", "a-smith", /Finished mixes/i],
    ["Yolanda", "Yolanda Vexley", "a-yolanda", /Payroll/i],
  ] as const)("after typing %s, Enter opens the client, not %s", (query, name, id, stolen) => {
    h.answers["search:commandPalette"] = {
      clients: [{ _id: id, name, type: "artist" }],
      sessions: [],
      invoices: [],
      songs: [],
    };
    render({ query, typed: query, settled: query });
    expect(selectedValue()).toBe(`${SERVER_ROW}client:${id}`);
    expect(selectedValue() ?? "").not.toMatch(stolen);
    enter();
    expect(h.onGo).toHaveBeenCalledWith(`/roster/${id}`);
  });

  it("keeps earlier results visible while a refined query loads", () => {
    h.answers["search:commandPalette"] = zebulon;
    render({ query: "Zeb", typed: "Zeb", settled: "Zeb" });
    expect(node.textContent).toContain("Zebulon Quasar");
    delete h.answers["search:commandPalette"];
    render({ query: "Zebu", typed: "Zebu", settled: "Zebu" });
    expect(node.textContent).toContain("Zebulon Quasar");
    expect(node.textContent).toContain("Searching…");
    expect(node.textContent).not.toContain("Nothing matches that.");
  });
});
