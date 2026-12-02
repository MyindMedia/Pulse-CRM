/* QA #215 follow-up: the seven staff reads that still leaked client money
 * after the first pass. Each case goes through the real function with a real
 * identity, so a missing redact is a failing test, not a comment. */
import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

function rec(v: unknown): Record<string, unknown> {
  return (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
}

const NO_MONEY = [
  ["engineer", "user_engineer"],
  ["assistant_engineer", "user_assistant"],
  ["producer", "user_producer"],
  ["intern", "user_intern"],
  ["artist_relations", "user_frontdesk"],
] as const;

async function studio() {
  const t = convexTest(schema);
  await t.run(async (ctx) => {
    await ctx.db.insert("orgs", { orgId: "pulse-demo", name: "Demo", slug: "demo", tier: "growth", status: "active" });
    const people: Array<[string, string, string]> = [
      ["Olu", "owner", "user_owner"],
      ["Mo", "manager", "user_manager"],
      ["Ann", "accountant", "user_accountant"],
      ...NO_MONEY.map(([role, subject]) => [role, role, subject] as [string, string, string]),
    ];
    for (const [name, role, subject] of people) {
      await ctx.db.insert("members", {
        orgId: "pulse-demo", name, role: role as never, email: `${subject}@demo.com`, skills: [],
        clerkUserId: subject, payType: "hourly", payRateCents: 4500,
      });
    }
  });
  const as = (subject: string) => t.withIdentity({ subject, name: subject });
  const owner = as("user_owner");
  const roomId = await owner.mutation(api.rooms.create, { name: "Studio A", hourlyRateCents: 7500 });
  const start = Date.now() + 86_400_000;
  const { sessionId } = await owner.mutation(api.sessions.create, {
    title: "Mix day", clientName: "Nova Reign", serviceType: "mixing", roomId,
    startTime: start, endTime: start + 2 * 3_600_000, rateCents: 40000, depositCents: 10000,
  });
  const artistId = await t.run(async (ctx) => (await ctx.db.query("artists").first())!._id);
  await t.run(async (ctx) => {
    await ctx.db.patch(artistId, { lifetimeValueCents: 123400, sessionCount: 3 });
  });
  return { t, as, owner, roomId, sessionId, artistId, start };
}

describe("L1 songs.get: no lifetime value, session money or sync fee without invoices.read", () => {
  it("strips artist, session and sync money for the floor, and keeps them for the owner", async () => {
    const { t, as, owner, sessionId, artistId } = await studio();
    await owner.mutation(api.payments.record, { sessionId, kind: "deposit" });
    const songId = await owner.mutation(api.songs.create, { title: "Intro", artistId, kind: "single" });
    await t.run(async (ctx) => {
      await ctx.db.patch(sessionId, { songId });
      await ctx.db.insert("syncOpportunities", {
        orgId: "pulse-demo", songId, supervisorName: "Ada", outlet: "film",
        stage: "pitched", feeCents: 50000, updatedAt: Date.now(),
      });
    });

    const books = rec(await owner.query(api.songs.get, { id: songId }));
    const booksSession = rec((books.sessions as unknown[])[0]);
    expect(rec(books.artist).lifetimeValueCents).toBe(123400);
    expect(booksSession.rateCents).toBe(40000);
    expect(booksSession.depositCents).toBe(10000);
    expect(booksSession.depositPaid).toBe(true);
    expect(booksSession.amountPaidCents).toBe(10000);
    expect(rec((books.syncs as unknown[])[0]).feeCents).toBe(50000);

    const floor = as("user_engineer");
    const out = rec(await floor.query(api.songs.get, { id: songId }));
    expect(out.title).toBe("Intro");
    expect(rec(out.artist).name).toBe("Nova Reign");
    expect("lifetimeValueCents" in rec(out.artist)).toBe(false);
    for (const f of ["rateCents", "depositCents", "depositPaid", "amountPaidCents"]) {
      expect(f in rec((out.sessions as unknown[])[0]), f).toBe(false);
    }
    expect("feeCents" in rec((out.syncs as unknown[])[0])).toBe(false);

    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    const mo = rec(await as("user_manager").query(api.songs.get, { id: songId }));
    expect("lifetimeValueCents" in rec(mo.artist)).toBe(false);
    expect("rateCents" in rec((mo.sessions as unknown[])[0])).toBe(false);
    expect("feeCents" in rec((mo.syncs as unknown[])[0])).toBe(false);
  });
});

describe("L2 dataRights.exportArtist: money fields need invoices.read; the export itself stays on artists.read", () => {
  it("a floor role can still export the client's PII, but not rates, invoices, payments or values", async () => {
    const { t, as, owner, sessionId, artistId } = await studio();
    await owner.mutation(api.payments.record, { sessionId, kind: "deposit" });
    await t.run(async (ctx) => {
      await ctx.db.insert("invoices", {
        orgId: "pulse-demo", artistId, sessionId, number: "QA-215", status: "sent",
        lineItems: [{ label: "Mix day", amountCents: 40000 }],
        amountCents: 40000, dueDate: Date.now() + 86400000,
      });
      await ctx.db.insert("opportunities", {
        orgId: "pulse-demo", artistId, title: "EP", stage: "qualified", valueCents: 90000,
        serviceType: "mixing", probability: 0.5, updatedAt: Date.now(),
      });
    });

    const books = await owner.query(api.dataRights.exportArtist, { artistId });
    expect(books?.subject.lifetimeValueCents).toBe(123400);
    expect(books?.sessions[0].rateCents).toBe(40000);
    expect(books?.payments[0].amountCents).toBe(10000);
    expect(books?.invoices[0].amountCents).toBe(40000);
    expect(books?.opportunities[0].valueCents).toBe(90000);

    const floor = await as("user_engineer").query(api.dataRights.exportArtist, { artistId });
    expect(floor?.subject.name).toBe("Nova Reign");
    expect(floor?.sessions[0].title).toBe("Mix day");
    expect("lifetimeValueCents" in (floor?.subject ?? {})).toBe(false);
    expect("rateCents" in (floor?.sessions[0] ?? {})).toBe(false);
    expect("amountCents" in (floor?.payments[0] ?? {})).toBe(false);
    expect("amountCents" in (floor?.invoices[0] ?? {})).toBe(false);
    expect("valueCents" in (floor?.opportunities[0] ?? {})).toBe(false);
  });
});

describe("L3 visitors.directory: lifetime spend is invoices.read", () => {
  it("nulls lifetimeSpendCents for the floor and keeps it for the owner", async () => {
    const { t, as, owner, artistId } = await studio();
    await t.run(async (ctx) => {
      const artist = (await ctx.db.get(artistId))!;
      await ctx.db.insert("visitors", {
        orgId: "pulse-demo", name: artist.name, email: (artist.email ?? "nova@demo.com").toLowerCase(),
        artistId, checkInAt: Date.now(), source: "front_desk",
      });
    });
    const books = await owner.query(api.visitors.directory, {});
    expect(books[0].lifetimeSpendCents).toBe(123400);
    expect(books[0].lifetimeBookings).toBe(3);

    const floor = await as("user_engineer").query(api.visitors.directory, {});
    expect(floor[0].name).toBe("Nova Reign");
    expect(floor[0].lifetimeBookings).toBe(3);
    expect(floor[0].lifetimeSpendCents).toBeNull();

    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    const mo = await as("user_manager").query(api.visitors.directory, {});
    expect(mo[0].lifetimeSpendCents).toBeNull();
  });
});

describe("L4 predictions.roomPricing: the query itself needs invoices.read", () => {
  it("refuses the floor and a manager with money off; the owner still gets rates", async () => {
    const { as, owner } = await studio();
    const rows = await owner.query(api.predictions.roomPricing, {});
    expect(rows[0].hourlyRateCents).toBe(7500);
    expect(rows[0].suggestedRateCents).toBeTypeOf("number");

    await expect(as("user_engineer").query(api.predictions.roomPricing, {})).rejects.toThrow();
    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    await expect(as("user_manager").query(api.predictions.roomPricing, {})).rejects.toThrow();
  });
});

describe("L5 patchCables stock: cable value and cost are invoices.read (same rule as equipment money)", () => {
  it("names and counts stay; value and purchase cost do not, without invoices.read", async () => {
    const { t, as, owner } = await studio();
    const id = await t.run(async (ctx) =>
      ctx.db.insert("equipment", {
        orgId: "pulse-demo", name: "XLR 10ft", category: "cable", status: "available",
        quantity: 10, purchaseCents: 2500, currentValueCents: 2000,
      }),
    );

    const booksStock = await owner.query(api.patchCables.stock, {});
    expect(booksStock[0].currentValueCents).toBe(2000);
    expect((await owner.query(api.patchCables.stockSummary, {})).valueCents).toBe(20000);
    const booksItem = await owner.query(api.patchCables.stockItem, { id });
    expect(booksItem?.purchaseCents).toBe(2500);
    expect(booksItem?.currentValueCents).toBe(2000);

    const floor = as("user_engineer");
    const stock = await floor.query(api.patchCables.stock, {});
    expect(stock[0].name).toBe("XLR 10ft");
    expect(stock[0].quantity).toBe(10);
    expect("currentValueCents" in stock[0]).toBe(false);
    expect((await floor.query(api.patchCables.stockSummary, {})).valueCents).toBeNull();
    const item = await floor.query(api.patchCables.stockItem, { id });
    expect(item?.name).toBe("XLR 10ft");
    expect("purchaseCents" in (item ?? {})).toBe(false);
    expect("currentValueCents" in (item ?? {})).toBe(false);
  });
});

describe("L6 sessions.addGear: the floor answer has no addOnTotalCents", () => {
  it("withholds the add-on total from an engineer and still writes the add-on", async () => {
    const { t, as, owner, sessionId } = await studio();
    const equipmentId = await t.run(async (ctx) =>
      ctx.db.insert("equipment", {
        orgId: "pulse-demo", name: "Neve 1073", category: "outboard", purchaseCents: 100000,
        currentValueCents: 90000, rentable: true, rentalPriceCents: 5000, quantity: 1, status: "available",
      }),
    );
    const eng = (await as("user_engineer").mutation(api.sessions.addGear, { id: sessionId, equipmentId })) as Record<string, unknown>;
    expect("rateCents" in eng).toBe(false);
    expect("addOnTotalCents" in eng).toBe(false);
    const row = await t.run(async (ctx) => ctx.db.get(sessionId));
    expect(row?.addOns).toHaveLength(1);

    const books = (await owner.mutation(api.sessions.addGear, {
      id: sessionId,
      equipmentId: await t.run(async (ctx) =>
        ctx.db.insert("equipment", {
          orgId: "pulse-demo", name: "U47", category: "mic", purchaseCents: 200000,
          currentValueCents: 180000, rentable: true, rentalPriceCents: 7500, quantity: 1, status: "available",
        }),
      ),
    })) as Record<string, unknown>;
    expect(books.addOnTotalCents).toBeTypeOf("number");
    expect(books.rateCents).toBeTypeOf("number");
  });
});

describe("L7 royalties: a manager with money off is refused, even though the role is still manager", () => {
  it("gates statements on invoices.read, not the manager role label", async () => {
    const t = convexTest(schema);
    await t.run(async (ctx) => {
      await ctx.db.insert("agencies", {
        agencyId: "ag", name: "Ag", slug: "ag", plan: "max", status: "active",
        ownerClerkUserId: "u_ag", ownerEmail: "o@x", royaltiesEnabled: true,
      });
      await ctx.db.insert("orgs", { orgId: "o1", name: "S", slug: "s", tier: "max", status: "active", agencyId: "ag" });
      for (const [name, role, subject] of [
        ["Owner", "owner", "u_owner"],
        ["Mo", "manager", "u_mgr"],
      ] as const) {
        await ctx.db.insert("members", { orgId: "o1", name, role, skills: [], clerkUserId: subject });
      }
    });
    const as = (user: string) => t.withIdentity({ subject: user, name: user, orgId: "o1" });
    expect(await as("u_mgr").query(api.royalties.status, {})).toEqual({ available: true, reason: null });
    expect(await as("u_mgr").query(api.royalties.statements, {})).toEqual([]);

    await as("u_owner").mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    expect(await as("u_mgr").query(api.royalties.status, {})).toEqual({ available: false, reason: "role" });
    await expect(as("u_mgr").query(api.royalties.statements, {})).rejects.toThrow();
    // The owner is unaffected.
    expect(await as("u_owner").query(api.royalties.status, {})).toEqual({ available: true, reason: null });
    expect(await as("u_owner").query(api.royalties.statements, {})).toEqual([]);
  });
});

describe("L8 insights.open and agent.listInsights: no dollar figures without invoices.read", () => {
  it("drops money-kind and money-bearing insight prose for the floor, and keeps floor-safe rows", async () => {
    const { t, as, owner } = await studio();
    await t.run(async (ctx) => {
      const row = (kind: "recap" | "reengage" | "revenue" | "risk" | "opportunity", title: string, body: string) =>
        ctx.db.insert("insights", {
          orgId: "pulse-demo", kind, title, body, status: "new", severity: "info",
        });
      await row("opportunity", "Dana Whitfield shortlisted the topline at a $15k fee", "Follow up this week.");
      await row("revenue", "Revenue is ahead of the monthly goal", "Keep the rooms booked.");
      await row("risk", "Comp leakage: $8,000 given away", "Review comps.");
      await row("recap", "Session notes from yesterday", "The band wanted more guitar.");
      await ctx.db.insert("agentInsights", {
        orgId: "pulse-demo",
        title: "A $15k sync fee is moving",
        explanation: "Dana shortlisted the topline.",
        severity: "opportunity",
        status: "active",
        createdAt: Date.now(),
      });
      await ctx.db.insert("agentInsights", {
        orgId: "pulse-demo",
        title: "The mix notes are ready to send",
        explanation: "Nothing about money in this one.",
        severity: "info",
        status: "active",
        createdAt: Date.now(),
      });
    });

    const ownerOpen = await owner.query(api.insights.open, {});
    expect(ownerOpen.some((r: { title: string }) => r.title.includes("$15k"))).toBe(true);
    expect(ownerOpen.some((r: { kind: string }) => r.kind === "revenue")).toBe(true);
    const ownerAgent = await owner.query(api.agent.listInsights, {});
    expect(ownerAgent.some((r: { title: string }) => r.title.includes("$15k"))).toBe(true);

    const floor = as("user_engineer");
    const open = await floor.query(api.insights.open, {});
    expect(open.some((r: { title: string }) => r.title === "Session notes from yesterday")).toBe(true);
    expect(JSON.stringify(open)).not.toMatch(/\$\d/);
    expect(open.some((r: { kind: string }) => r.kind === "revenue")).toBe(false);
    const listed = await floor.query(api.agent.listInsights, {});
    expect(listed.some((r: { title: string }) => r.title === "The mix notes are ready to send")).toBe(true);
    expect(JSON.stringify(listed)).not.toMatch(/\$\d/);

    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    expect(JSON.stringify(await as("user_manager").query(api.insights.open, {}))).not.toMatch(/\$\d/);
  });
});

describe("L9 marketing/results.perPost: revenue is invoices.read, not just marketing.read", () => {
  it("keeps clicks and bookings for an engineer, and drops revenueCents", async () => {
    const { t, as, owner } = await studio();
    const now = Date.now();
    const postId = await t.run(async (ctx) => {
      const post = await ctx.db.insert("socialPosts", {
        orgId: "pulse-demo", template: "rate_promo", status: "published", caption: "Book this week",
        media: [], accountIds: [], scheduledFor: now - 2 * 86_400_000, timezone: "UTC", ghlType: "post",
        submittedBy: "user_owner", createdAt: now, updatedAt: now, publishedAt: now - 2 * 86_400_000,
      });
      await ctx.db.insert("bookingVisits", {
        orgId: "pulse-demo", visitorKey: "v1", step: "page", day: "2026-11-28",
        createdAt: now - 86_400_000, postId: post,
      } as never);
      await ctx.db.insert("bookingVisits", {
        orgId: "pulse-demo", visitorKey: "v2", step: "booked", day: "2026-11-29",
        createdAt: now - 86_400_000, postId: post, amountCents: 40000,
      } as never);
      return post;
    });
    const range = { from: now - 30 * 86_400_000, to: now + 86_400_000 };
    const books = (await owner.query(api.marketing.results.perPost, range)).find((r) => r.postId === postId);
    expect(books?.clicks).toBe(1);
    expect(books?.bookings).toBe(1);
    expect(books?.revenueCents).toBe(40000);

    const floor = (await as("user_engineer").query(api.marketing.results.perPost, range)).find((r) => r.postId === postId);
    expect(floor?.clicks).toBe(1);
    expect(floor?.bookings).toBe(1);
    expect(floor && "revenueCents" in floor).toBe(false);
  });
});

describe("L10 payouts.settings: point value is insights.read (the books)", () => {
  it("omits pointValueCents for staff without the books, and keeps autoPayouts", async () => {
    const { t, as, owner } = await studio();
    await t.run(async (ctx) => {
      const org = (await ctx.db.query("orgs").withIndex("by_org", (q) => q.eq("orgId", "pulse-demo")).first())!;
      await ctx.db.patch(org._id, { autoPayouts: true, pointValueCents: 5000 });
    });
    const books = await owner.query(api.payouts.settings, {});
    expect(books.autoPayouts).toBe(true);
    expect(books.pointValueCents).toBe(5000);

    const floor = await as("user_engineer").query(api.payouts.settings, {});
    expect(floor.autoPayouts).toBe(true);
    expect("pointValueCents" in floor).toBe(false);

    // A pay figure belongs to insights.read (the books), not invoices.read alone.
    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    const mo = await as("user_manager").query(api.payouts.settings, {});
    expect("pointValueCents" in mo).toBe(false);
  });
});

describe("mentionsMoney: amounts written without a leading $", () => {
  it("catches k/m fees, currency codes, dollars, trailing symbols and fullwidth, and ignores plain numbers", async () => {
    const { mentionsMoney } = await import("./lib/money");
    expect(mentionsMoney("$15k fee")).toBe(true);
    expect(mentionsMoney("shortlisted the topline at a 15k fee")).toBe(true);
    expect(mentionsMoney("a 1.5m deal")).toBe(true);
    expect(mentionsMoney("USD 1200")).toBe(true);
    expect(mentionsMoney("1200 usd")).toBe(true);
    expect(mentionsMoney("1,200 dollars")).toBe(true);
    expect(mentionsMoney("15 €")).toBe(true);
    expect(mentionsMoney("＄15")).toBe(true);
    expect(mentionsMoney("2,000 bucks")).toBe(true);
    expect(mentionsMoney("US$1200")).toBe(true);
    expect(mentionsMoney("US $1200")).toBe(true);
    expect(mentionsMoney("fifteen thousand dollars")).toBe(true);
    expect(mentionsMoney("day rate of 500")).toBe(true);
    expect(mentionsMoney("hourly rate of 75")).toBe(true);
    expect(mentionsMoney("session rate 450")).toBe(true);

    expect(mentionsMoney("15 takes")).toBe(false);
    expect(mentionsMoney("BPM 120")).toBe(false);
    expect(mentionsMoney("cents")).toBe(false);
    expect(mentionsMoney("paid")).toBe(false);
    expect(mentionsMoney("rate")).toBe(false);
    expect(mentionsMoney("deposit")).toBe(false);
    expect(mentionsMoney("USD")).toBe(false);
    expect(mentionsMoney("$ per hour")).toBe(false);
    // "rate" is only money next to a money cue, not a sample/bit/frame rate.
    expect(mentionsMoney("sample rate of 48k")).toBe(false);
    expect(mentionsMoney("rate of 48k")).toBe(false);
    expect(mentionsMoney("bit rate of 320k")).toBe(false);
    expect(mentionsMoney("frame rate of 24k")).toBe(false);
    expect(mentionsMoney("tell us 1200 people showed up")).toBe(false);
    expect(mentionsMoney("tell US 1200 people")).toBe(false);
    expect(mentionsMoney("US 1200")).toBe(false);
    expect(mentionsMoney("dollars are tight this month")).toBe(false);
  });
});

describe("N1 agent.listApprovals: no invoice or money-bearing approvals without invoices.read", () => {
  it("filters money approvals for the floor and keeps job-relevant non-money ones", async () => {
    const { t, as, owner } = await studio();
    await t.run(async (ctx) => {
      const row = (
        actionType: "create_invoice" | "update_invoice" | "schedule_session" | "send_email" | "deliver_files",
        title: string,
        explanation: string,
        proposedPayload: Record<string, unknown>,
      ) =>
        ctx.db.insert("agentApprovals", {
          orgId: "pulse-demo",
          actionType,
          title,
          explanation,
          proposedPayload,
          riskLevel: "medium",
          status: "pending",
          createdAt: Date.now(),
        });
      await row("create_invoice", "Invoice Nova $4,200", "Bill $4,200 balance", { amountCents: 420000 });
      await row("update_invoice", "Update the Nova invoice", "Adjust the remaining balance", { amountCents: 150000 });
      await row("send_email", "Bill the remaining balance", "Send the invoice email for $4,200", { to: "nova@x.com", subject: "Invoice", body: "Please pay $4,200" });
      await row("schedule_session", "Lock in Thursday mix", "Confirm the room and time.", { startTime: Date.now() + 86_400_000 });
      await row("deliver_files", "Send the stems", "The mix is ready.", { files: ["stems.zip"] });
    });

    const books = await owner.query(api.agent.listApprovals, {});
    expect(books.some((r: { title: string }) => r.title.includes("Invoice Nova"))).toBe(true);
    expect(books.some((r: { proposedPayload?: { amountCents?: number } }) => r.proposedPayload?.amountCents === 420000)).toBe(true);
    expect(books.some((r: { title: string }) => r.title === "Lock in Thursday mix")).toBe(true);

    const floor = await as("user_engineer").query(api.agent.listApprovals, {});
    expect(floor.some((r: { title: string }) => r.title === "Lock in Thursday mix")).toBe(true);
    expect(floor.some((r: { title: string }) => r.title === "Send the stems")).toBe(true);
    expect(floor.some((r: { actionType: string }) => r.actionType === "create_invoice" || r.actionType === "update_invoice")).toBe(false);
    expect(JSON.stringify(floor)).not.toMatch(/\$\d/);
    expect(floor.some((r: { proposedPayload?: { amountCents?: number } }) => "amountCents" in (r.proposedPayload ?? {}))).toBe(false);

    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    const mo = await as("user_manager").query(api.agent.listApprovals, {});
    expect(mo.some((r: { actionType: string }) => r.actionType === "create_invoice")).toBe(false);
    expect(mo.some((r: { title: string }) => r.title === "Lock in Thursday mix")).toBe(true);
  });
});

describe("N2 songs.aiActivity: insights and artifact summaries go through redactInsights", () => {
  it("drops money-bearing song insights and artifact summaries for the floor", async () => {
    const { t, as, owner, sessionId, artistId } = await studio();
    const songId = await owner.mutation(api.songs.create, { title: "Topline", artistId, kind: "single" });
    await t.run(async (ctx) => {
      await ctx.db.patch(sessionId, { songId });
      await ctx.db.insert("insights", {
        orgId: "pulse-demo",
        kind: "opportunity",
        title: "Quoted $15k fee on this song",
        body: "Dana is waiting on a reply.",
        entityType: "song",
        entityId: songId as string,
        status: "new",
        severity: "opportunity",
      });
      await ctx.db.insert("insights", {
        orgId: "pulse-demo",
        kind: "recap",
        title: "Mix notes from Tuesday",
        body: "They wanted more guitar in the chorus.",
        entityType: "song",
        entityId: songId as string,
        status: "new",
        severity: "info",
      });
      await ctx.db.insert("aiArtifacts", {
        orgId: "pulse-demo",
        kind: "weekly_briefing",
        title: "This week's briefing",
        summary: "Revenue $42,000 this week, 3 overdue invoices",
        source: "fallback",
        status: "ready",
        generatedAt: Date.now(),
      });
      await ctx.db.insert("aiArtifacts", {
        orgId: "pulse-demo",
        kind: "session_recap",
        sessionId,
        title: "Tuesday recap",
        summary: "Tracked vocals and marked the punch list.",
        source: "fallback",
        status: "ready",
        generatedAt: Date.now(),
      });
    });

    const books = await owner.query(api.songs.aiActivity, { songId });
    expect(books.insights.some((r: { title: string }) => r.title.includes("$15k"))).toBe(true);
    expect(books.artifacts.some((r: { summary: string }) => r.summary.includes("$42,000"))).toBe(true);
    expect(books.insights.some((r: { title: string }) => r.title === "Mix notes from Tuesday")).toBe(true);

    const floor = await as("user_engineer").query(api.songs.aiActivity, { songId });
    expect(floor.insights.some((r: { title: string }) => r.title === "Mix notes from Tuesday")).toBe(true);
    expect(floor.artifacts.some((r: { title: string }) => r.title === "Tuesday recap")).toBe(true);
    expect(JSON.stringify(floor)).not.toMatch(/\$\d/);
    expect(floor.insights.some((r: { title: string }) => r.title.includes("$15k"))).toBe(false);
    expect(floor.artifacts.some((r: { summary: string }) => /\$\d/.test(r.summary))).toBe(false);
  });
});

describe("N3 payroll.getSchedule: no throw for staff without insights.read", () => {
  it("returns null for the floor instead of throwing, and still returns the schedule for the owner", async () => {
    const { t, as, owner } = await studio();
    await t.run(async (ctx) => {
      const org = (await ctx.db.query("orgs").withIndex("by_org", (q) => q.eq("orgId", "pulse-demo")).first())!;
      await ctx.db.patch(org._id, { payrollSchedule: "monthly", payrollAnchorDate: "2026-06-29" });
    });
    const books = await owner.query(api.payroll.getSchedule, {});
    expect(books).toEqual({ schedule: "monthly", anchorDate: "2026-06-29" });

    const floor = await as("user_engineer").query(api.payroll.getSchedule, {});
    expect(floor).toBeNull();

    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    expect(await as("user_manager").query(api.payroll.getSchedule, {})).toBeNull();
  });
});

describe("manager with money off cannot approve or reject a hidden invoice", () => {
  it("refuses approveRequest and rejectRequest with CAPABILITY_DENIED, and leaves the row pending", async () => {
    const { t, as, owner } = await studio();
    const { invoiceId, sessionId } = await t.run(async (ctx) => {
      const invoiceId = await ctx.db.insert("agentApprovals", {
        orgId: "pulse-demo",
        actionType: "create_invoice",
        title: "Invoice Nova $4,200",
        explanation: "Bill $4,200 balance",
        proposedPayload: { amountCents: 420000 },
        riskLevel: "medium",
        status: "pending",
        createdAt: Date.now(),
      });
      const sessionId = await ctx.db.insert("agentApprovals", {
        orgId: "pulse-demo",
        actionType: "schedule_session",
        title: "Lock in Thursday mix",
        explanation: "Confirm the room and time.",
        proposedPayload: { startTime: Date.now() + 86_400_000 },
        riskLevel: "medium",
        status: "pending",
        createdAt: Date.now(),
      });
      return { invoiceId, sessionId };
    });

    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    const mo = as("user_manager");
    await expect(mo.mutation(api.agent.approveRequest, { id: invoiceId })).rejects.toThrow(/CAPABILITY_DENIED/);
    expect((await t.run((ctx) => ctx.db.get(invoiceId)))?.status).toBe("pending");
    await expect(mo.mutation(api.agent.rejectRequest, { id: invoiceId })).rejects.toThrow(/CAPABILITY_DENIED/);
    expect((await t.run((ctx) => ctx.db.get(invoiceId)))?.status).toBe("pending");

    // Non-money work is still theirs to decide.
    await mo.mutation(api.agent.rejectRequest, { id: sessionId });
    expect((await t.run((ctx) => ctx.db.get(sessionId)))?.status).toBe("rejected");

    // Owner can still approve the invoice.
    await owner.mutation(api.agent.approveRequest, { id: invoiceId });
    expect((await t.run((ctx) => ctx.db.get(invoiceId)))?.status).toMatch(/approved|executed/);
  });
});
