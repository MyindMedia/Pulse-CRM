/* Staff without `invoices.read` get no client money from the server, and can
 * not run a payment action. The UI hides the money section too (spec 03), but
 * this suite is the proof that hiding is not the only thing standing there:
 * every check goes through the real functions with real identities.
 *
 * Roles without the capability: engineer, assistant_engineer, producer, intern,
 * artist_relations, and a manager once the owner turns "Managers can see money"
 * off. Roles with it: owner, manager (switch on), accountant. */
import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { redactActivity, redactMessages } from "./lib/money";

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
  return { t, as, owner, roomId, sessionId, artistId, start };
}

describe("payment reads and writes need invoices.read / invoices.send", () => {
  for (const [role, subject] of NO_MONEY) {
    it(`${role}: cannot read a session's payments or record one`, async () => {
      const { t, as, owner, sessionId } = await studio();
      await owner.mutation(api.payments.record, { sessionId, kind: "deposit" });
      const user = as(subject);

      await expect(user.query(api.payments.forSession, { sessionId })).rejects.toThrow();
      await expect(user.query(api.payments.recent, {})).rejects.toThrow();
      await expect(user.query(api.payments.recentDeposits, {})).rejects.toThrow();
      await expect(user.mutation(api.payments.record, { sessionId, kind: "balance" })).rejects.toThrow();
      await expect(user.mutation(api.sessions.payDeposit, { id: sessionId })).rejects.toThrow();
      await expect(user.mutation(api.sessions.setComp, { id: sessionId, compType: "comped" })).rejects.toThrow();
      await expect(user.mutation(api.sessions.sendPayLinkSms, { id: sessionId })).rejects.toThrow();

      // The refused balance payment wrote nothing: still just the owner's deposit.
      const rows = await t.run(async (ctx) => ctx.db.query("payments").collect());
      expect(rows).toHaveLength(1);
      expect(rows[0].kind).toBe("deposit");
    });
  }

  it("owner, manager and accountant can read payments; the ledger is the session's own studio only", async () => {
    const { as, owner, sessionId } = await studio();
    await owner.mutation(api.payments.record, { sessionId, kind: "deposit" });
    for (const subject of ["user_owner", "user_manager", "user_accountant"]) {
      const rows = await as(subject).query(api.payments.forSession, { sessionId });
      expect(rows, subject).toHaveLength(1);
    }
  });

  it("a studio cannot read another studio's payments by session id", async () => {
    const { t, owner, sessionId } = await studio();
    await owner.mutation(api.payments.record, { sessionId, kind: "deposit" });
    await t.run(async (ctx) => {
      await ctx.db.insert("orgs", { orgId: "org_b", name: "B", slug: "b", tier: "growth", status: "active" });
      await ctx.db.insert("members", {
        orgId: "org_b", name: "Bea", role: "owner", email: "bea@b.com", skills: [], clerkUserId: "user_bea",
        payType: "hourly", payRateCents: 1,
      });
    });
    const bea = t.withIdentity({ subject: "user_bea", name: "Bea" });
    expect(await bea.query(api.payments.forSession, { sessionId })).toEqual([]);
  });

  it("applying a package credit rewrites the rate, so it is a payment action", async () => {
    const { t, as, owner, sessionId, artistId } = await studio();
    const productId = await owner.mutation(api.packages.create, { name: "10h", hours: 10, priceCents: 100000 });
    await t.run(async (ctx) => {
      await ctx.db.insert("packageCredits", {
        orgId: "pulse-demo", artistId, productId, name: "10h", hoursTotal: 10, hoursRemaining: 10,
        priceCents: 100000, status: "active", purchasedAt: Date.now(),
      } as never);
    });
    const creditId = await t.run(async (ctx) => (await ctx.db.query("packageCredits").first())!._id);
    for (const [, subject] of NO_MONEY) {
      await expect(as(subject).mutation(api.packages.redeem, { sessionId, creditId, hours: 1 })).rejects.toThrow();
    }
    const row = await t.run(async (ctx) => ctx.db.get(sessionId));
    expect(row?.rateCents).toBe(40000);
    const res = await owner.mutation(api.packages.redeem, { sessionId, creditId, hours: 1 });
    expect(res.rateCents).toBe(30000);
  });

  it("membership plans and memberships are the rate card: invoices.read only", async () => {
    const { as, owner } = await studio();
    await owner.mutation(api.memberships.createPlan, { name: "Gold", priceCents: 9900, billingInterval: "month" });
    expect(await as("user_manager").query(api.memberships.listPlans, {})).toHaveLength(1);
    for (const [, subject] of NO_MONEY) {
      await expect(as(subject).query(api.memberships.listPlans, {})).rejects.toThrow();
      await expect(as(subject).query(api.memberships.listMemberships, {})).rejects.toThrow();
    }
  });
});

describe("reads strip the figures for staff without invoices.read", () => {
  it("song overview: no open balance and no 'Collect balance' cue", async () => {
    const { t, as, owner, roomId, artistId, start } = await studio();
    const songId = await owner.mutation(api.songs.create, { title: "Intro", artistId, kind: "single" });
    const later = start + 6 * 3_600_000;
    await owner.mutation(api.sessions.create, {
      title: "Tracking", clientName: "Nova Reign", serviceType: "recording", roomId, songId,
      startTime: later, endTime: later + 3_600_000, rateCents: 20000,
    });
    expect(t).toBeDefined();
    const books = await as("user_manager").query(api.songs.overview, { songId });
    expect(books?.openBalanceCents).toBe(20000);
    expect(books?.nextAction).toBe("Collect balance");
    for (const [, subject] of NO_MONEY) {
      const floor = await as(subject).query(api.songs.overview, { songId });
      expect(floor?.openBalanceCents, subject).toBeNull();
      expect(floor?.nextAction, subject).not.toBe("Collect balance");
    }
  });

  it("session reads drop rate, deposit and paid fields entirely (not zeros)", async () => {
    const { as, sessionId } = await studio();
    for (const [, subject] of NO_MONEY) {
      const s = (await as(subject).query(api.sessions.get, { id: sessionId })) as Record<string, unknown>;
      expect(s.title).toBe("Mix day");
      for (const f of ["rateCents", "depositCents", "depositPaid", "amountPaidCents", "listValueCents"]) {
        expect(f in s, `${subject} ${f}`).toBe(false);
      }
    }
    const books = (await as("user_manager").query(api.sessions.get, { id: sessionId })) as Record<string, unknown>;
    expect(books.rateCents).toBe(40000);
  });

  it("a manager with 'Managers can see money' off is treated like the floor", async () => {
    const { as, owner, sessionId } = await studio();
    await owner.mutation(api.payments.record, { sessionId, kind: "deposit" });
    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    const mo = as("user_manager");
    await expect(mo.query(api.payments.forSession, { sessionId })).rejects.toThrow();
    await expect(mo.mutation(api.payments.record, { sessionId, kind: "balance" })).rejects.toThrow();
    const s = (await mo.query(api.sessions.get, { id: sessionId })) as Record<string, unknown>;
    expect("rateCents" in s).toBe(false);
  });

  it("gear options name the gear but carry no rental price for the floor", async () => {
    const { t, as, owner, sessionId } = await studio();
    await t.run(async (ctx) => {
      await ctx.db.insert("equipment", {
        orgId: "pulse-demo", name: "Neve 1073", category: "outboard", purchaseCents: 100000, currentValueCents: 90000,
        rentable: true, rentalPriceCents: 5000, quantity: 1, status: "available",
      } as never);
    });
    const [books] = (await owner.query(api.sessions.gearOptions, { id: sessionId })) as Array<Record<string, unknown>>;
    expect(books.priceCents).toBe(5000);
    for (const [, subject] of NO_MONEY) {
      const [row] = (await as(subject).query(api.sessions.gearOptions, { id: sessionId })) as Array<Record<string, unknown>>;
      expect(row.name).toBe("Neve 1073");
      expect("priceCents" in row, subject).toBe(false);
    }
  });

  it("floor actions answer without the new rate, and still do the work", async () => {
    const { t, as, owner, sessionId } = await studio();
    await t.run(async (ctx) => {
      await ctx.db.insert("equipment", {
        orgId: "pulse-demo", name: "Neve 1073", category: "outboard", purchaseCents: 100000, currentValueCents: 90000,
        rentable: true, rentalPriceCents: 5000, quantity: 1, status: "available",
      } as never);
    });
    const eng = as("user_engineer");
    const extended = (await eng.mutation(api.sessions.extend, { id: sessionId, addMinutes: 30 })) as Record<string, unknown>;
    expect(extended.endTime).toBeTypeOf("number");
    expect("rateCents" in extended).toBe(false);

    const equipmentId = await t.run(async (ctx) => (await ctx.db.query("equipment").first())!._id);
    const added = (await eng.mutation(api.sessions.addGear, { id: sessionId, equipmentId })) as Record<string, unknown>;
    expect("rateCents" in added).toBe(false);
    const row = await t.run(async (ctx) => ctx.db.get(sessionId));
    expect(row?.addOns).toHaveLength(1);

    // The owner still gets the figure.
    const later = (await owner.mutation(api.sessions.extend, { id: sessionId, addMinutes: 15 })) as Record<string, unknown>;
    expect(later.rateCents).toBeTypeOf("number");
  });

  it("the activity log and message log lose their money rows for the floor", async () => {
    const { t, as, owner, sessionId } = await studio();
    await owner.mutation(api.payments.record, { sessionId, kind: "deposit" });
    await owner.mutation(api.sessions.extend, { id: sessionId, addMinutes: 30 });
    const text = (rows: Array<{ summary: string; kind: string }>) => rows.map((r) => `${r.kind} ${r.summary}`).join("\n");

    const books = text(await owner.query(api.activity.recent, { limit: 50 }));
    expect(books).toMatch(/payment\.received/);
    expect(books).toMatch(/rate now \$/);

    for (const [, subject] of NO_MONEY) {
      const user = as(subject);
      const log = text(await user.query(api.activity.recent, { limit: 50 }));
      expect(log, subject).not.toMatch(/\$\d/);
      expect(log, subject).not.toMatch(/payment\./);
      expect(log, subject).toMatch(/extended by 30 min/); // the floor part survives
      const feed = text(await user.query(api.notifications.activityFeed, { limit: 50 }));
      expect(feed, subject).not.toMatch(/\$\d/);
      const forEntity = text(await user.query(api.activity.forEntity, { entityType: "session", entityId: sessionId }));
      expect(forEntity, subject).not.toMatch(/\$\d/);
      const extras = await user.query(api.sessionDetail.extras, { sessionId });
      expect(JSON.stringify(extras?.history ?? []), subject).not.toMatch(/\$\d/);
      const msgs = await user.query(api.notifications.forSession, { sessionId });
      expect(JSON.stringify(msgs), subject).not.toMatch(/\$\d/);
      const recent = await user.query(api.notifications.recent, {});
      expect(JSON.stringify(recent), subject).not.toMatch(/\$\d/);
    }
    expect(t).toBeDefined();
  });

  it("redactActivity and redactMessages: pure behaviour", () => {
    const rows = [
      { kind: "payment.received", summary: "$150 deposit payment cleared - Mix" },
      { kind: "session.rescheduled", summary: "Mix extended by 30 min - rate now $400" },
      { kind: "session.gear.added", summary: 'Neve added to "Mix" (+$50)' },
      { kind: "session.rescheduled", summary: "Mix moved to Mon" },
      { kind: "song.stage", summary: "Intro moved to mixing" },
      { kind: "misc", summary: "Something cost $20" },
    ];
    const floor = redactActivity(rows, { money: false, books: true }).map((r) => r.summary);
    expect(floor).toEqual(["Mix extended by 30 min", 'Neve added to "Mix"', "Mix moved to Mon", "Intro moved to mixing"]);
    expect(redactActivity(rows, { money: true, books: false })).toBe(rows);
    const msgs = [
      { kind: "session.paylink", subject: "Pay", body: "Your balance of $50" },
      { kind: "booking.confirmed", subject: "Confirmed", body: "See you Monday" },
    ];
    expect(redactMessages(msgs, { money: false, books: false })).toEqual([msgs[1]]);
  });
});

describe("redactActivity: session.comp does not swallow session.completed", () => {
  const rows = [
    { kind: "session.completed", summary: "Studio A session marked complete" },
    { kind: "session.comp.set", summary: "Session comp set" },
    { kind: "session.comp.cleared", summary: "Session comp cleared" },
    { kind: "session.comp", summary: "Session comp" },
  ];
  it("keeps session.completed for floor staff and still drops the comp kinds", () => {
    const kept = redactActivity(rows, { money: false, books: true }).map((r) => r.kind);
    expect(kept).toEqual(["session.completed"]);
  });
  it("returns every row to someone who can see money", () => {
    expect(redactActivity(rows, { money: true, books: false })).toBe(rows);
  });
});
