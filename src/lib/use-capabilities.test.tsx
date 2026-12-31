// @vitest-environment node
/* `canSeeClientMoney` is exactly `invoices.read`, the rule the server applies
   (convex/lib/money.ts moneySight), and is false until capabilities load.
   `insights.read` (the books) must not unlock client money. */
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const answer: { value: { role: string; kind: string; capabilities: string[] } | undefined } = { value: undefined };
vi.mock("./boot-snapshot", () => ({ useSnapshotQuery: () => answer.value }));
vi.mock("./use-hydrated", () => ({ useHydrated: () => true }));

const { useCapabilities } = await import("./use-capabilities");

function probe() {
  let out: ReturnType<typeof useCapabilities> | null = null;
  function P() {
    out = useCapabilities();
    return null;
  }
  renderToStaticMarkup(<P />);
  return out as unknown as ReturnType<typeof useCapabilities>;
}
const as = (capabilities: string[]) => {
  answer.value = { role: "x", kind: "studio", capabilities };
  return probe();
};

describe("canSeeClientMoney", () => {
  it("is false while capabilities are loading", () => {
    answer.value = undefined;
    expect(probe().canSeeClientMoney).toBe(false);
  });
  it("is true for invoices.read and nothing else", () => {
    expect(as(["invoices.read"]).canSeeClientMoney).toBe(true);
    expect(as(["insights.read", "invoices.send", "finance.refund", "sessions.edit"]).canSeeClientMoney).toBe(false);
    expect(as([]).canSeeClientMoney).toBe(false);
  });
  it("leaves canSeeFinancials broad, for revenue widgets only", () => {
    expect(as(["insights.read"]).canSeeFinancials).toBe(true);
  });
});
