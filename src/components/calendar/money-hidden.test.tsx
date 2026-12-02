// @vitest-environment node
/* Spec 03: staff without `invoices.read` see no client money in the session
   sheet, the booking card or the payment panel. Rendered with the same detail
   a real engineer's query returns (rate, deposit and paid fields dropped) and
   with the full detail an owner gets. */

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const viewer: { loaded: boolean; caps: Set<string> } = { loaded: true, caps: new Set() };

const FULL = {
  _id: "s1", title: "Mix day", status: "confirmed", serviceType: "mixing", artistId: "a1", artistName: "Nova Reign",
  startTime: Date.UTC(2026, 11, 3, 18), endTime: Date.UTC(2026, 11, 3, 20), intakeCompleted: false,
  roomId: "r1", roomName: "Studio A", rateCents: 40000, depositCents: 10000, depositPaid: false, amountPaidCents: 0,
  addOns: [{ equipmentId: "e1", name: "Neve 1073", priceCents: 5000 }],
};
// What the server sends someone without invoices.read: the fields are gone, not zeroed.
const { rateCents: _r, depositCents: _d, depositPaid: _p, amountPaidCents: _a, ...DROPPED } = FULL;
void _r; void _d; void _p; void _a;
const detail: { value: Record<string, unknown> } = { value: FULL };

vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(ref);
      if (name === "sessions:get") return detail.value;
      if (name === "sessions:gearOptions") return [];
      if (name === "packages:creditsForArtist") return [{ _id: "c1", name: "10h", hoursTotal: 10, hoursRemaining: 8, perHourCents: 10000 }];
      if (name === "sessions:payLink") return { url: "https://pay", balanceCents: 40000, hasPhone: true };
      if (name === "payments:forSession") return [];
      return undefined;
    },
    useQueries: () => ({}),
    useMutation: () => vi.fn(),
    useAction: () => vi.fn(),
    useConvex: () => ({}),
  };
});

vi.mock("@/lib/use-capabilities", () => ({
  useCapabilities: () => ({
    role: null,
    kind: null,
    loaded: viewer.loaded,
    can: (cap: string) => viewer.caps.has(cap) || viewer.caps.has(`${cap}.own`),
    canSeeFinancials: viewer.caps.has("invoices.read") || viewer.caps.has("insights.read"),
    canSeeClientMoney: viewer.loaded && viewer.caps.has("invoices.read"),
  }),
}));

// The modal chrome is Radix and portals; the body is what is under test.
vi.mock("@/components/ui/sheet", () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return { Sheet: Pass, SheetContent: Pass, SheetHeader: Pass, SheetTitle: Pass, SheetDescription: Pass, SheetBody: Pass, SheetFooter: Pass };
});
// Not money, and heavy: their own suites cover them.
vi.mock("./checklists-panel", () => ({ ChecklistsPanel: () => null }));
vi.mock("@/components/ai/session-ai-panel", () => ({ SessionAiPanel: () => null }));
vi.mock("./book-session-dialog", () => ({ BookSessionDialog: () => null }));
vi.mock("./comp-dialog", () => ({ CompDialog: () => null }));
vi.mock("@/components/bookings/pending-change-banner", () => ({ PendingChangeBanner: () => null }));
vi.mock("@/components/calendar/changed-in-google-badge", () => ({ ChangedInGoogleBadge: () => null }));
vi.mock("./session-extras", () => ({
  MessageLog: () => null, SessionFilesPanel: () => null, SessionHistoryPanel: () => null,
  SessionInvoicesPanel: () => <section>INVOICES-PANEL</section>, SessionNotesPanel: () => null, SpecialRequestsPanel: () => null,
}));
vi.mock("@/components/bookings/request-decision", () => ({ RequestBadge: () => null, RequestDecision: () => null }));
vi.mock("@/components/shell/entity-link", () => ({
  EntityLink: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/calendar" }));

const { SessionSheet } = await import("./session-sheet");
const { BookingCard } = await import("@/components/bookings/booking-card");
const { PaymentPanel } = await import("@/components/bookings/payment-panel");

const sheet = () => renderToStaticMarkup(<SessionSheet sessionId="s1" onClose={() => {}} />);
const MONEY_WORDS = [/\$/, /Unpaid/, /Paid in full/, /Take deposit/, /Comp \/ discount/, /Collect balance/, /Apply package/, /INVOICES-PANEL/, />Rate</, />Deposit</, /Paid \/ balance/, /Record a payment/];

describe("session sheet: client money (spec 03)", () => {
  for (const [label, caps] of [
    ["engineer", []],
    ["manager with Managers can see money off", ["sessions.edit", "schedule.manage"]],
    ["insights.read only (the books are not client money)", ["insights.read"]],
  ] as const) {
    it(`${label}: no rate, deposit, payment, invoice, package, collect, comp or $ anywhere`, () => {
      viewer.loaded = true;
      viewer.caps = new Set(caps);
      detail.value = DROPPED;
      const html = sheet();
      expect(html).toContain("Mix day");
      expect(html).toContain("Studio A");
      expect(html).toContain("Complete intake"); // floor work stays
      for (const re of MONEY_WORDS) expect(html, String(re)).not.toMatch(re);
    });
  }

  it("a viewer with the capability but a session that arrived without a rate still sees no $0", () => {
    viewer.loaded = true;
    viewer.caps = new Set(["invoices.read"]);
    detail.value = DROPPED;
    const html = sheet();
    expect(html).not.toMatch(/\$/);
    expect(html).not.toMatch(/Unpaid/);
  });

  it("while capabilities load, no money frame (not even for an owner)", () => {
    viewer.loaded = false;
    viewer.caps = new Set(["invoices.read"]);
    detail.value = FULL;
    const html = sheet();
    expect(html).toContain("Mix day");
    expect(html).not.toMatch(/\$/);
    expect(html).not.toMatch(/Unpaid|Take deposit|Paid in full/);
  });

  it("owner, manager (money on) and accountant keep the whole money stack", () => {
    viewer.loaded = true;
    viewer.caps = new Set(["invoices.read", "invoices.send", "sessions.edit"]);
    detail.value = FULL;
    const html = sheet();
    expect(html).toContain("$400"); // rate
    expect(html).toContain("$100"); // deposit
    expect(html).toContain("Unpaid");
    expect(html).toContain("Take deposit");
    expect(html).toContain("Comp / discount");
    expect(html).toContain("Collect balance");
    expect(html).toContain("Apply package hours");
    expect(html).toContain("INVOICES-PANEL");
    expect(html).toContain("Record a payment");
  });
});

describe("booking card and payment panel: client money (spec 03)", () => {
  const booking = {
    _id: "s1", title: "Mix day", status: "confirmed", artistId: "a1", artistName: "Nova Reign",
    startTime: 1, endTime: 2, roomName: "Studio A", rateCents: 40000, depositCents: 10000, amountPaidCents: 0,
  } as never;
  const dropped = { ...(booking as object), rateCents: undefined, depositCents: undefined, amountPaidCents: undefined } as never;

  it("no money line on a card for someone without invoices.read", () => {
    viewer.loaded = true;
    viewer.caps = new Set();
    const html = renderToStaticMarkup(<BookingCard booking={dropped} onClick={() => {}} />);
    expect(html).toContain("Mix day");
    expect(html).not.toMatch(/\$|due|Paid in full|NaN/);
  });

  it("keeps a hold's countdown (floor information) without the money line", () => {
    viewer.loaded = true;
    viewer.caps = new Set();
    const hold = { ...(dropped as object), status: "tentative", holdExpiresAt: Date.now() + 3_600_000 } as never;
    const html = renderToStaticMarkup(<BookingCard booking={hold} onClick={() => {}} />);
    expect(html).not.toMatch(/\$/);
    expect(html.length).toBeGreaterThan(0);
  });

  it("owner's card shows paid / total and the balance", () => {
    viewer.loaded = true;
    viewer.caps = new Set(["invoices.read"]);
    const html = renderToStaticMarkup(<BookingCard booking={booking} onClick={() => {}} />);
    expect(html).toContain("$400");
    expect(html).toContain("due");
  });

  it("the payment panel renders nothing without invoices.read, and while loading", () => {
    for (const [loaded, caps] of [[true, []], [false, ["invoices.read"]]] as const) {
      viewer.loaded = loaded;
      viewer.caps = new Set(caps);
      expect(renderToStaticMarkup(<PaymentPanel sessionId={"s1" as never} rateCents={40000} depositCents={10000} />)).toBe("");
    }
    viewer.loaded = true;
    viewer.caps = new Set(["invoices.read"]);
    const html = renderToStaticMarkup(<PaymentPanel sessionId={"s1" as never} rateCents={40000} depositCents={10000} />);
    expect(html).toContain("Record a payment");
    expect(html).toContain("No payments recorded");
  });
});
