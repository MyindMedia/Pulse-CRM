// @vitest-environment node
/* Front desk (artist relations) lacks rooms.read. The hook must skip the
   room-block queries and hide the UI, so /calendar does not error. */

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  caps: new Set<string>(),
  calls: [] as Array<unknown>,
}));

vi.mock("convex/react", () => ({
  useQuery: (_api: unknown, args: unknown) => {
    h.calls.push(args);
    if (args === "skip") return undefined;
    if (args && typeof args === "object" && args !== null && "from" in args) {
      return [
        {
          _id: "b1",
          roomId: "r1",
          startTime: 1,
          endTime: 2,
          granularity: "day",
          label: "Maint",
          artistId: null,
          artistName: null,
          note: null,
          hourlyRateCents: 10000,
          valueCents: 240000,
        },
      ];
    }
    return true;
  },
  useMutation: () => vi.fn(),
}));

vi.mock("@/lib/use-capabilities", () => ({
  useCapabilities: () => ({
    loaded: true,
    role: h.caps.has("rooms.edit") ? "owner" : "artist_relations",
    can: (cap: string) => h.caps.has(cap),
  }),
}));

const { useRoomBlocks, RoomBlocksSection } = await import("./room-blocks");

function probe(range = { from: 1, to: 2 }, roomId?: string) {
  let result: ReturnType<typeof useRoomBlocks> | null = null;
  function Probe() {
    result = useRoomBlocks(range, roomId);
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  return result!;
}

describe("useRoomBlocks without rooms.read", () => {
  beforeEach(() => {
    h.caps = new Set();
    h.calls = [];
  });

  it("skips the queries and returns disabled / empty for front desk", () => {
    const r = probe();
    expect(r.enabled).toBe(false);
    expect(r.canEdit).toBe(false);
    expect(r.blocks).toEqual([]);
    expect(h.calls.length).toBeGreaterThan(0);
    expect(h.calls.every((a) => a === "skip")).toBe(true);
  });

  it("hides the room-page blocks section for front desk", () => {
    const html = renderToStaticMarkup(
      React.createElement(RoomBlocksSection, { roomId: "r1", roomName: "Room A" }),
    );
    expect(html).toBe("");
  });
});

describe("useRoomBlocks with rooms.read", () => {
  beforeEach(() => {
    h.caps = new Set(["rooms.read", "rooms.edit"]);
    h.calls = [];
  });

  it("loads blocks and allows edit for an owner", () => {
    const r = probe();
    expect(r.enabled).toBe(true);
    expect(r.canEdit).toBe(true);
    expect(r.blocks).toHaveLength(1);
    expect(r.blocks[0].label).toBe("Maint");
    expect(h.calls).toContainEqual({});
    expect(h.calls.some((a) => a !== "skip" && a && typeof a === "object" && "from" in (a as object))).toBe(true);
  });

  it("renders the room-page blocks section for an owner", () => {
    const html = renderToStaticMarkup(
      React.createElement(RoomBlocksSection, { roomId: "r1", roomName: "Room A" }),
    );
    expect(html).toContain("Blocked dates");
    expect(html).toContain("Block room");
    expect(html).toContain("Maint");
  });
});
