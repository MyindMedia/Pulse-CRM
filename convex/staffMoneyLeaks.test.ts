/* QA #215 follow-up: the seven staff reads that still leaked client money
 * after the first pass. Each case goes through the real function with a real
 * identity, so a missing redact is a failing test, not a comment. */
import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

/** Loose bag for leak assertions: we only check for keys and a few known figures. */
type Bag = {
  title?: string;
  artist?: { name?: string; lifetimeValueCents?: number } & Record<string, unknown>;
  sessions?: Array<{ rateCents?: number; depositCents?: number; depositPaid?: boolean; amountPaidCents?: number } & Record<string, unknown>>;
  syncs?: Array<{ feeCents?: number } & Record<string, unknown>>;
} & Record<string, unknown>;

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

    const books = await owner.query(api.songs.get, { id: songId }) as Bag;
    expect(books.artist.lifetimeValueCents).toBe(123400);
    expect(books.sessions[0].rateCents).toBe(40000);
    expect(books.sessions[0].depositCents).toBe(10000);
    expect(books.sessions[0].depositPaid).toBe(true);
    expect(books.sessions[0].amountPaidCents).toBe(10000);
    expect(books.syncs[0].feeCents).toBe(50000);

    const floor = as("user_engineer");
    const out = await floor.query(api.songs.get, { id: songId }) as Bag;
    expect(out.title).toBe("Intro");
    expect(out.artist.name).toBe("Nova Reign");
    expect("lifetimeValueCents" in out.artist).toBe(false);
    for (const f of ["rateCents", "depositCents", "depositPaid", "amountPaidCents"]) {
      expect(f in out.sessions[0], f).toBe(false);
    }
    expect("feeCents" in out.syncs[0]).toBe(false);

    await owner.mutation(api.orgs.setManagersSeeMoney, { enabled: false });
    const mo = await as("user_manager").query(api.songs.get, { id: songId }) as Bag;
    expect("lifetimeValueCents" in mo.artist).toBe(false);
    expect("rateCents" in mo.sessions[0]).toBe(false);
    expect("feeCents" in mo.syncs[0]).toBe(false);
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
    const eng = (await as("user_engineer").mutation(api.sessions.addGear, { id: sessionId, equipmentId })) as Bag;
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
    })) as Bag;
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
