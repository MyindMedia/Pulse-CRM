/* The Cmd-K palette's server query (search.commandPalette): org-scoped,
   capped, bounded, and invoices only for invoices.read, decided on the
   server. Real identities through the real function, as money.test.ts does. */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PALETTE_LIMIT, invoiceExactNumbers, invoiceRank, invoiceSearchTerms, paletteTerm, rankInvoices, selectInvoices } from "./lib/paletteSearch";

type T = ReturnType<typeof convexTest>;

async function seedOrg(t: T, orgId: string, opts: { disabled?: string[] } = {}) {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert("orgs", {
      orgId, name: orgId, slug: orgId, tier: "max", status: "active",
      ...(opts.disabled ? { disabledFeatures: opts.disabled } : {}),
    });
    await ctx.db.insert("members", { orgId, name: "Owner", role: "owner", clerkUserId: `${orgId}-owner`, skills: [] });
    await ctx.db.insert("members", { orgId, name: "Eng", role: "engineer", clerkUserId: `${orgId}-eng`, skills: [] });
    return id;
  });
}

const artist = (orgId: string, name: string, extra: Record<string, unknown> = {}) => ({
  orgId, name, type: "artist" as const, genres: [], tags: [], status: "active" as const,
  lifetimeValueCents: 987_654, sessionCount: 0, reliability: "solid" as const, ...extra,
});
const session = (orgId: string, artistId: Id<"artists">, title: string, startTime = 1_800_000_000_000) => ({
  orgId, title, artistId, serviceType: "recording" as const, startTime, endTime: startTime + 3_600_000,
  status: "confirmed" as const, rateCents: 55_555, depositCents: 11_111, depositPaid: false, intakeCompleted: false,
});
const song = (orgId: string, artistId: Id<"artists">, title: string) => ({
  orgId, title, artistId, kind: "single" as const, stage: "demo" as const, moodTags: [],
  referenceTracks: [], revisionsIncluded: 2, revisionsUsed: 0,
});
const invoice = (orgId: string, artistId: Id<"artists">, number: string, amountCents = 42_000) => ({
  orgId, number, artistId, status: "sent" as const, lineItems: [{ label: "Mix", amountCents }],
  amountCents, dueDate: 1_900_000_000_000,
});

describe("search.commandPalette", () => {
  let t: T;
  let org1Doc: Id<"orgs">;
  let sky: Id<"artists">;
  let otherSky: Id<"artists">;

  const owner = (org = "org1") => t.withIdentity({ subject: `${org}-owner`, name: "Owner", orgId: org });
  const engineer = (org = "org1") => t.withIdentity({ subject: `${org}-eng`, name: "Eng", orgId: org });
  const q = (who: ReturnType<typeof owner>, term: string) => who.query(api.search.commandPalette, { q: term });

  beforeEach(async () => {
    t = convexTest(schema);
    org1Doc = await seedOrg(t, "org1");
    await seedOrg(t, "org2");
    await t.run(async (ctx) => {
      sky = await ctx.db.insert("artists", artist("org1", "Skyline Rae"));
      otherSky = await ctx.db.insert("artists", artist("org2", "Skyline Other Studio"));
      const s1 = await ctx.db.insert("sessions", session("org1", sky, "Vocal tracking"));
      await ctx.db.insert("sessions", session("org2", otherSky, "Vocal tracking secret"));
      await ctx.db.insert("invoices", { ...invoice("org1", sky, "INV-0042"), sessionId: s1 });
      await ctx.db.insert("invoices", invoice("org2", otherSky, "INV-0042"));
      await ctx.db.insert("songs", song("org1", sky, "Skyfall Demo"));
      await ctx.db.insert("songs", song("org2", otherSky, "Skyfall Secret"));
    });
  });

  it("returns nothing for a query under two characters, without reading", async () => {
    for (const term of ["", " ", "s", " s "]) {
      expect(await q(owner(), term)).toEqual({ clients: [], sessions: [], invoices: [], songs: [] });
    }
    expect(paletteTerm("  ab ")).toBe("ab");
    expect(paletteTerm("a")).toBe("");
  });

  it("finds a client, a session by title, a session by client name, and an invoice by number", async () => {
    const byClient = await q(owner(), "Skyline");
    expect(byClient.clients.map((c) => c.name)).toEqual(["Skyline Rae"]);
    expect(byClient.sessions.map((s) => s.title)).toEqual(["Vocal tracking"]);
    expect(byClient.sessions[0].clientName).toBe("Skyline Rae");
    expect(byClient.invoices.map((i) => i.number)).toEqual(["INV-0042"]);

    const byTitle = await q(owner(), "Vocal");
    expect(byTitle.sessions.map((s) => s.title)).toEqual(["Vocal tracking"]);
    expect(byTitle.clients).toEqual([]);

    const byNumber = await q(owner(), "INV-0042");
    expect(byNumber.invoices.map((i) => i.number)).toEqual(["INV-0042"]);
    expect(byNumber.invoices[0]).toMatchObject({ clientName: "Skyline Rae", status: "sent", amountCents: 42_000 });
  });

  it("is limited to the caller's org on every group", async () => {
    const mine = await q(owner("org1"), "Sky");
    const theirs = await q(owner("org2"), "Sky");
    const all = (r: typeof mine) => JSON.stringify(r);
    expect(all(mine)).not.toMatch(/Other Studio|secret|Secret/);
    expect(all(theirs)).not.toMatch(/Skyline Rae|Vocal tracking"|Skyfall Demo/);
    // org2's own data comes back to org2.
    expect(theirs.clients.map((c) => c.name)).toEqual(["Skyline Other Studio"]);
    expect(theirs.invoices).toHaveLength(1);
    expect(theirs.songs.map((s) => s.title)).toEqual(["Skyfall Secret"]);
    // A title hit (no client name involved) is org-scoped too.
    const vocalMine = await q(owner("org1"), "Vocal");
    expect(vocalMine.sessions.map((x) => x.title)).toEqual(["Vocal tracking"]);
    expect((await q(owner("org2"), "Vocal")).sessions.map((x) => x.title)).toEqual(["Vocal tracking secret"]);
    // Same invoice number in both orgs: each sees only its own.
    const a = await q(owner("org1"), "INV-0042");
    const b = await q(owner("org2"), "INV-0042");
    expect(a.invoices).toHaveLength(1);
    expect(b.invoices).toHaveLength(1);
    expect(a.invoices[0]._id).not.toBe(b.invoices[0]._id);
  });

  it("omits invoices for a role without invoices.read, on the server", async () => {
    const eng = await q(engineer(), "INV-0042");
    expect(eng.invoices).toEqual([]);
    // No invoice document, number or amount anywhere in what the engineer is sent.
    const body = JSON.stringify(await q(engineer(), "Skyline"));
    expect(body).not.toContain("INV-0042");
    expect(body).not.toContain("42000");
    expect(body).not.toContain("amountCents");
    // It does not throw, and client + session search still works for them.
    const rows = await q(engineer(), "Skyline");
    expect(rows.invoices).toEqual([]);
    expect(rows.clients.map((c) => c.name)).toEqual(["Skyline Rae"]);
    expect(rows.sessions.map((s) => s.title)).toEqual(["Vocal tracking"]);
    // The owner holds invoices.read, so the same words do return it.
    expect((await q(owner(), "INV-0042")).invoices).toHaveLength(1);
  });

  it("omits invoices when the Payments module is switched off, even for the owner", async () => {
    await t.run(async (ctx) => {
      await ctx.db.patch(org1Doc, { disabledFeatures: ["payments"] });
    });
    const r = await q(owner(), "Skyline");
    expect(r.invoices).toEqual([]);
    expect(r.clients).toHaveLength(1);
  });

  it("skips a group whose module is off, and does not mention it", async () => {
    await t.run(async (ctx) => {
      await ctx.db.patch(org1Doc, { disabledFeatures: ["songs", "calendar"] });
    });
    const r = await q(owner(), "Sky");
    expect(r.songs).toEqual([]);
    expect(r.sessions).toEqual([]);
    expect(r.clients).toHaveLength(1);
  });

  it("keeps catalog-only import rows out of the clients", async () => {
    await t.run(async (ctx) => {
      await ctx.db.insert("artists", artist("org1", "Skyscraper Catalog Only", { catalogOnly: true }));
    });
    expect((await q(owner(), "Skyscraper")).clients).toEqual([]);
  });

  it("never returns money: no rates, deposits, balances or lifetime value", async () => {
    const r = await q(owner(), "Skyline");
    const body = JSON.stringify({ c: r.clients, s: r.sessions });
    for (const word of ["rateCents", "depositCents", "depositPaid", "lifetimeValueCents", "amountPaidCents", "987654", "55555", "11111"]) {
      expect(body).not.toContain(word);
    }
    expect(Object.keys(r.sessions[0]).sort()).toEqual(["_id", "clientName", "startTime", "status", "title"]);
    expect(Object.keys(r.clients[0]).sort()).toEqual(["_id", "name", "status", "type"]);
  });

  it("caps every group, however many rows match", async () => {
    await t.run(async (ctx) => {
      for (let n = 0; n < 40; n++) {
        const id = await ctx.db.insert("artists", artist("org1", `Skyward ${n}`));
        await ctx.db.insert("sessions", session("org1", id, `Skyward mix ${n}`, 1_800_000_000_000 + n));
        await ctx.db.insert("sessions", session("org1", sky, `Skyward extra ${n}`, 1_800_000_000_000 + n));
        await ctx.db.insert("invoices", invoice("org1", id, `INV-SKY-${n}`));
        await ctx.db.insert("invoices", invoice("org1", sky, `INV-SKYLINE-${n}`));
        await ctx.db.insert("songs", song("org1", id, `Skyward song ${n}`));
      }
    });
    const r = await q(owner(), "Sky");
    expect(r.clients.length).toBeLessThanOrEqual(PALETTE_LIMIT);
    expect(r.sessions.length).toBeLessThanOrEqual(PALETTE_LIMIT);
    expect(r.invoices.length).toBeLessThanOrEqual(PALETTE_LIMIT);
    expect(r.songs.length).toBeLessThanOrEqual(PALETTE_LIMIT);
    // And they were not empty: the cap cut a real result set, it did not hide one.
    expect(r.clients.length).toBe(PALETTE_LIMIT);
    expect(r.sessions.length).toBe(PALETTE_LIMIT);
    expect(r.invoices.length).toBe(PALETTE_LIMIT);
    expect(r.songs.length).toBe(PALETTE_LIMIT);
  });

  it("finds a client who is not among the first eight on the roster", async () => {
    await t.run(async (ctx) => {
      for (const n of "ABCDEFGHIJ") await ctx.db.insert("artists", artist("org1", `${n} Early ${n}`));
      await ctx.db.insert("artists", artist("org1", "Zephyr Last"));
    });
    expect((await q(owner(), "Zephyr")).clients.map((c) => c.name)).toEqual(["Zephyr Last"]);
  });

  it("returns invoices newest first", async () => {
    await t.run(async (ctx) => {
      await ctx.db.insert("invoices", invoice("org1", sky, "INV-0100"));
      await ctx.db.insert("invoices", invoice("org1", sky, "INV-0101"));
    });
    const r = await q(owner(), "Skyline");
    expect(r.invoices.map((i) => i.number)).toEqual(["INV-0101", "INV-0100", "INV-0042"]);
  });

  it("ranks an exact invoice number first, and does not drop it behind newer ones", async () => {
    await t.run(async (ctx) => {
      for (let n = 0; n < 12; n++) {
        await ctx.db.insert("invoices", invoice("org1", sky, `INV-1${String(n).padStart(3, "0")}`));
      }
    });
    const exact = await q(owner(), "INV-0042");
    expect(exact.invoices[0]?.number).toBe("INV-0042");
    // Client name + number: the exact invoice stays first even when this
    // client has a pile of newer invoices that would otherwise fill the cap.
    const compound = await q(owner(), "Skyline INV-0042");
    expect(compound.invoices[0]?.number).toBe("INV-0042");
    expect(compound.clients.map((c) => c.name)).toEqual(["Skyline Rae"]);
  });

  it("caps after ranking, so an exact number is never pushed out by newer rows", () => {
    const rows = Array.from({ length: 12 }, (_, n) => ({
      number: `INV-1${String(n).padStart(3, "0")}`,
      _creationTime: 200 + n,
    }));
    rows.unshift({ number: "INV-0042", _creationTime: 1 });
    const newestFirst = [...rows].sort((a, b) => b._creationTime - a._creationTime).slice(0, PALETTE_LIMIT);
    expect(newestFirst.map((r) => r.number)).not.toContain("INV-0042");
    const ranked = rankInvoices(rows, "INV-0042").slice(0, PALETTE_LIMIT);
    expect(ranked[0]?.number).toBe("INV-0042");
    expect(ranked).toHaveLength(PALETTE_LIMIT);
  });

  it("invoiceSearchTerms never adds an INV- prefix the person did not type", () => {
    const terms = invoiceSearchTerms("42");
    expect(terms).toContain("0042");
    expect(terms).toContain("042");
    expect(terms.some((t) => /inv/i.test(t))).toBe(false);
    expect(invoiceSearchTerms("999").some((t) => /inv/i.test(t))).toBe(false);
    expect(invoiceSearchTerms("INV-0042")).toEqual(expect.arrayContaining(["INV-0042", "0042"]));
    expect(invoiceExactNumbers("42")).toEqual(expect.arrayContaining(["INV-0042", "INV-042", "0042"]));
  });

  it("ranks a padded invoice as an exact match for a bare number, and not a peer of INV- noise", () => {
    expect(invoiceRank("INV-0042", "42")).toBe(0);
    expect(invoiceRank("INV-042", "42")).toBe(0);
    expect(invoiceRank("INV-1011", "42")).toBe(2);
    expect(invoiceRank("INV-1011", "999")).toBe(2);
    expect(selectInvoices(
      [
        { number: "INV-0042", _creationTime: 1 },
        { number: "INV-1011", _creationTime: 99 },
      ],
      "42",
    ).map((r) => r.number)).toEqual(["INV-0042"]);
    expect(selectInvoices(
      [
        { number: "INV-1011", _creationTime: 99 },
        { number: "INV-1004", _creationTime: 98 },
      ],
      "999",
    )).toEqual([]);
  });

  it("finds INV-0042 through the real query path for a bare 42, even among many newer INV- invoices", async () => {
    await t.run(async (ctx) => {
      for (let n = 0; n < 12; n++) {
        await ctx.db.insert("invoices", invoice("org1", sky, `INV-1${String(n).padStart(3, "0")}`));
      }
    });
    const r = await q(owner(), "42");
    expect(r.invoices.map((i) => i.number)).toContain("INV-0042");
    expect(r.invoices[0]?.number).toBe("INV-0042");
    // Not a fallback of the eight newest INV- rows (INV-1011 … INV-1004).
    expect(r.invoices[0]?.number).not.toMatch(/^INV-1/);
  });

  it("returns no invoices for a number that matches nothing, not the newest INV- rows", async () => {
    await t.run(async (ctx) => {
      for (let n = 0; n < 12; n++) {
        await ctx.db.insert("invoices", invoice("org1", sky, `INV-1${String(n).padStart(3, "0")}`));
      }
    });
    expect((await q(owner(), "999")).invoices).toEqual([]);
  });

  it("treats an accented query as the same as the unaccented name", async () => {
    await t.run(async (ctx) => {
      await ctx.db.insert("artists", artist("org1", "Zebulon Quasar"));
    });
    expect((await q(owner(), "Zébulon")).clients.map((c) => c.name)).toEqual(["Zebulon Quasar"]);
  });

  it("sorts matching clients A–Z, with an exact name first", async () => {
    await t.run(async (ctx) => {
      for (const n of ["Patl", "Pata", "Patk", "Pat"]) {
        await ctx.db.insert("artists", artist("org1", n));
      }
    });
    expect((await q(owner(), "Pat")).clients.map((c) => c.name)).toEqual(["Pat", "Pata", "Patk", "Patl"]);
  });

  it("for a client name, returns the soonest upcoming sessions, not the most recently created", async () => {
    const now = Date.now();
    const day = 86_400_000;
    await t.run(async (ctx) => {
      await ctx.db.insert("sessions", session("org1", sky, "Midnight Overdub", now + day));
      for (let n = 0; n < 8; n++) {
        await ctx.db.insert("sessions", session("org1", sky, `Overdub Block ${n}`, now + (20 + n) * day));
      }
      await ctx.db.insert("sessions", session("org1", sky, "Last week", now - day));
    });
    const r = await q(owner(), "Skyline");
    expect(r.sessions[0]?.title).toBe("Midnight Overdub");
    expect(r.sessions.map((s) => s.title)[0]).not.toMatch(/^Overdub Block/);
  });

  it("does not collect an org's tables: the source reads only through take() and search indexes", () => {
    const src = readFileSync(new URL("./search.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/\.collect\(/);
    expect(src).not.toMatch(/\.filter\(\(?\s*q/); // no full-scan filter()
    // Every db read in the file ends in take(): count queries vs takes.
    const reads = src.match(/ctx\.db\s*\.query\(/g)?.length ?? 0;
    const takes = src.match(/\.take\(/g)?.length ?? 0;
    expect(reads).toBeGreaterThan(0);
    expect(takes).toBeGreaterThanOrEqual(reads);
    for (const banned of ["artists.roster", "songs.picker", "sessions.list", "invoices.list"]) {
      expect(src).not.toContain(banned);
    }
  });
});
