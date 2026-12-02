import { describe, it, expect, beforeEach } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

describe("artists", () => {
  let t: ReturnType<typeof convexTest>;
  let artist: Id<"artists">;

  beforeEach(async () => {
    t = convexTest(schema);
    const ids = await t.run(async (ctx) => {
      await ctx.db.insert("orgs", {
        orgId: "org1", name: "S", slug: "studio", tier: "core", status: "active",
      });
      await ctx.db.insert("members", { orgId: "org1", name: "Owner", role: "owner", clerkUserId: "u1", skills: [] });
      await ctx.db.insert("members", { orgId: "org1", name: "Intern", role: "intern", clerkUserId: "u2", skills: [] });
      const artist = await ctx.db.insert("artists", {
        orgId: "org1", name: "Sky", type: "artist", genres: [], tags: [],
        status: "active", lifetimeValueCents: 0, sessionCount: 0, reliability: "solid",
      });
      return { artist };
    });
    artist = ids.artist;
  });

  const owner = () => t.withIdentity({ subject: "u1", name: "Owner", orgId: "org1" });
  const intern = () => t.withIdentity({ subject: "u2", name: "Intern", orgId: "org1" });

  it("okToFeature is unset by default and round-trips through update", async () => {
    expect((await owner().query(api.artists.get, { id: artist }))?.okToFeature).toBeUndefined();

    await owner().mutation(api.artists.update, { id: artist, okToFeature: true });
    expect((await owner().query(api.artists.get, { id: artist }))?.okToFeature).toBe(true);

    await owner().mutation(api.artists.update, { id: artist, okToFeature: false });
    expect((await owner().query(api.artists.get, { id: artist }))?.okToFeature).toBe(false);
  });

  it("update requires artists.edit, so an intern cannot flip okToFeature", async () => {
    await expect(
      intern().mutation(api.artists.update, { id: artist, okToFeature: true }),
    ).rejects.toThrow();
    expect((await owner().query(api.artists.get, { id: artist }))?.okToFeature).toBeUndefined();
  });
});


describe("walk-in contacts stay off intern Clients queries", () => {
  let t: ReturnType<typeof convexTest>;
  let walkIn: Id<"artists">;
  let booked: Id<"artists">;
  let existingWhoVisited: Id<"artists">;

  beforeEach(async () => {
    t = convexTest(schema);
    const ids = await t.run(async (ctx) => {
      await ctx.db.insert("orgs", {
        orgId: "org1", name: "S", slug: "studio", tier: "growth", status: "active",
      });
      await ctx.db.insert("members", { orgId: "org1", name: "Owner", role: "owner", clerkUserId: "u1", skills: [] });
      await ctx.db.insert("members", { orgId: "org1", name: "Intern", role: "intern", clerkUserId: "u2", skills: [] });
      await ctx.db.insert("members", {
        orgId: "org1", name: "Assistant", role: "assistant_engineer", clerkUserId: "u3", skills: [],
      });
      const booked = await ctx.db.insert("artists", {
        orgId: "org1", name: "Sky Line", type: "artist", email: "sky@studio.com", phone: "555-1000",
        genres: [], tags: [], status: "active", lifetimeValueCents: 10_000, sessionCount: 2, reliability: "solid",
        source: "web_booking",
      });
      const existingWhoVisited = await ctx.db.insert("artists", {
        orgId: "org1", name: "Booked Client", type: "artist", email: "booked@studio.com", phone: "555-2000",
        genres: [], tags: ["Visitor"], status: "active", lifetimeValueCents: 4_000, sessionCount: 1, reliability: "solid",
        source: "web_booking",
      });
      const walkIn = await ctx.db.insert("artists", {
        orgId: "org1", name: "Ray Walkin", type: "other", email: "raywalkin@example.com", phone: "555-0101",
        genres: [], tags: ["Visitor"], status: "lead", lifetimeValueCents: 0, sessionCount: 0, reliability: "solid",
        source: "visitor_qr",
      });
      await ctx.db.insert("activity", {
        orgId: "org1",
        kind: "visitor.checked_in",
        summary: "Ray Walkin checked in at the front desk",
        entityType: "visitor",
        accent: "gold",
      });
      return { booked, existingWhoVisited, walkIn };
    });
    booked = ids.booked;
    existingWhoVisited = ids.existingWhoVisited;
    walkIn = ids.walkIn;
  });

  const owner = () => t.withIdentity({ subject: "u1", name: "Owner", orgId: "org1" });
  const intern = () => t.withIdentity({ subject: "u2", name: "Intern", orgId: "org1" });
  const assistant = () => t.withIdentity({ subject: "u3", name: "Assistant", orgId: "org1" });

  const contacts = (row: { name?: string; email?: string; phone?: string } | null | undefined) => ({
    name: row?.name,
    email: row?.email,
    phone: row?.phone,
  });

  const leakBlob = (value: unknown) => JSON.stringify(value);

  it("hides the walk-in from intern list, roster and counts, and leaves real clients visible", async () => {
    const internList = await intern().query(api.artists.list, {});
    expect(internList.map((r) => r._id).sort()).toEqual([booked, existingWhoVisited].sort());
    expect(internList.map((r) => contacts(r))).toEqual(
      expect.arrayContaining([
        { name: "Sky Line", email: "sky@studio.com", phone: "555-1000" },
        { name: "Booked Client", email: "booked@studio.com", phone: "555-2000" },
      ]),
    );
    expect(leakBlob(internList)).not.toContain("Ray Walkin");
    expect(leakBlob(internList)).not.toContain("raywalkin@example.com");
    expect(leakBlob(internList)).not.toContain("555-0101");

    const internRoster = await intern().query(api.artists.roster, {});
    expect(internRoster.map((r) => r.name).sort()).toEqual(["Booked Client", "Sky Line"]);

    const internCounts = await intern().query(api.artists.counts, {});
    expect(internCounts).toEqual({ total: 2, lead: 0, active: 2, vip: 0, dormant: 0 });
  });

  it("returns null from get for a walk-in intern, and the full contact for a real client", async () => {
    expect(await intern().query(api.artists.get, { id: walkIn })).toBeNull();
    expect(contacts(await intern().query(api.artists.get, { id: booked }))).toEqual({
      name: "Sky Line", email: "sky@studio.com", phone: "555-1000",
    });
    expect(contacts(await intern().query(api.artists.get, { id: existingWhoVisited }))).toEqual({
      name: "Booked Client", email: "booked@studio.com", phone: "555-2000",
    });
  });

  it("does not return the walk-in when an intern searches their name", async () => {
    const asIntern = await intern().query(api.artists.list, { search: "Ray Walkin" });
    const asOwner = await owner().query(api.artists.list, { search: "Ray Walkin" });
    expect(leakBlob(asIntern)).not.toContain("Ray Walkin");
    expect(leakBlob(asIntern)).not.toContain("raywalkin@example.com");
    expect(leakBlob(asIntern)).not.toContain("555-0101");
    // Search indexes are not always populated under convex-test. When they
    // are, the owner still finds the walk-in and the intern does not.
    if (asOwner.some((r) => r._id === walkIn)) {
      expect(asIntern).toEqual([]);
    }
  });

  it("lets an owner and an assistant engineer still read walk-in contacts", async () => {
    for (const as of [owner, assistant]) {
      const list = await as().query(api.artists.list, {});
      const ray = list.find((r) => r._id === walkIn);
      expect(contacts(ray)).toEqual({
        name: "Ray Walkin", email: "raywalkin@example.com", phone: "555-0101",
      });
      expect(list).toHaveLength(3);

      expect(contacts(await as().query(api.artists.get, { id: walkIn }))).toEqual({
        name: "Ray Walkin", email: "raywalkin@example.com", phone: "555-0101",
      });

      const counts = await as().query(api.artists.counts, {});
      expect(counts).toEqual({ total: 3, lead: 1, active: 2, vip: 0, dormant: 0 });

      const roster = await as().query(api.artists.roster, {});
      expect(roster.map((r) => r.name)).toContain("Ray Walkin");
    }
  });

  it("keeps walk-in contacts off the intern artists mirror, and on the owner's", async () => {
    const internSnap = await intern().query(api.sync.snapshot, { table: "artists" });
    expect(leakBlob(internSnap.docs)).not.toContain("Ray Walkin");
    expect(leakBlob(internSnap.docs)).not.toContain("raywalkin@example.com");
    expect(leakBlob(internSnap.docs)).not.toContain("555-0101");
    expect(internSnap.docs.map((d) => d.name).sort()).toEqual(["Booked Client", "Sky Line"]);

    const ownerSnap = await owner().query(api.sync.snapshot, { table: "artists" });
    const ray = ownerSnap.docs.find((d) => d._id === walkIn);
    expect(contacts(ray as { name?: string; email?: string; phone?: string } | undefined)).toEqual({
      name: "Ray Walkin", email: "raywalkin@example.com", phone: "555-0101",
    });
  });

  it("leaves intern activity-feed check-in names alone", async () => {
    const feed = await intern().query(api.activity.recent, {});
    expect(feed.some((row) => row.summary === "Ray Walkin checked in at the front desk")).toBe(true);
  });

  it("keeps a sourceless existing client visible to the intern after check-in", async () => {
    const marcoId = await t.run(async (ctx) =>
      ctx.db.insert("artists", {
        orgId: "org1", name: "Marco Manualadd", type: "artist",
        email: "marco@studio.com", phone: "555-3000",
        genres: [], tags: [], status: "active", lifetimeValueCents: 2_000,
        sessionCount: 1, reliability: "solid",
      }),
    );

    await t.mutation(api.visitors.register, {
      slug: "studio", termsAccepted: true,
      name: "Marco Manualadd", email: "marco@studio.com",
    });

    const after = await t.run(async (ctx) => ctx.db.get(marcoId));
    expect(after!.source).toBeUndefined();
    expect(after!.tags).toContain("Visitor");

    const internList = await intern().query(api.artists.list, {});
    const row = internList.find((r) => r._id === marcoId);
    expect(contacts(row)).toEqual({
      name: "Marco Manualadd", email: "marco@studio.com", phone: "555-3000",
    });
    expect(contacts(await intern().query(api.artists.get, { id: marcoId }))).toEqual({
      name: "Marco Manualadd", email: "marco@studio.com", phone: "555-3000",
    });
  });
});
