// QA #221 re-check of 73fd84c7: scrub performance, thrown errors, the
// receipts bypass, phone boundaries, and a real client sharing a walk-in's
// phone.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ConvexError } from "convex/values";
import { api } from "./_generated/api";
import { setup, as, ORG } from "./qa221Regression/qa221Fixture";
import { scrubWalkInText, scrubAgainstContacts, scrubAgainstContactsFast, phonePatterns } from "./lib/visitorContacts";

const CONTACT = /(zelda\.quill|yara\.walk|walkin-qa\.test|walkin-qa%40|yara-walk-walkin|(?<!\d)\(?555\)?[ ./\-]?01[ .\-]?[47][27](?!\d)|5550177(?!\d)|5550142(?!\d)|15550177(?!\d))/i;
const X = "Yara (555) 0177 yara.walk@walkin-qa.test; Zelda 555-0142 zelda.quill@walkin-qa.test";

async function thrown(p: Promise<unknown>): Promise<{ err: unknown; text: string }> {
  try {
    await p;
    return { err: null, text: "(no error)" };
  } catch (e) {
    const err = e as { message?: string; data?: unknown };
    return { err: e, text: String(err?.message ?? e) + " | data=" + JSON.stringify(err?.data ?? null) };
  }
}

describe("thrown errors are scrubbed for callers without visitors.read", () => {
  it("sessions.create clash: the intern's error is scrubbed, message and data, and stays a ConvexError", async () => {
    const f = await setup();
    await f.t.run(async (ctx) => {
      const s = (await ctx.db.get(f.sessionId))!;
      await ctx.db.patch(s._id, { title: "Yara tracking day " + X });
    });
    const args = { title: "Overlap", artistId: f.ids.r1, serviceType: "mixing", roomId: f.roomId, startTime: f.start + 1800_000, endTime: f.start + 3600_000 } as never;
    const intern = await thrown(as(f.t, "intern").mutation(api.sessions.create, args));
    expect(intern.text).toMatch(/conflicts with/);
    expect(intern.text).not.toMatch(CONTACT);
    expect(intern.err).toBeInstanceOf(ConvexError);
    const owner = await thrown(f.t.withIdentity({ subject: "u_owner", orgId: ORG, name: "owner" }).mutation(api.sessions.create, args));
    expect(owner.text).toMatch(CONTACT);
  });

  it("songs.update duplicate ISRC: a role without visitors.read gets no stored title", async () => {
    const f = await setup();
    const ids = await f.t.run(async (ctx) => {
      const songs = await ctx.db.query("songs").collect();
      const yara = songs.find((s) => s.artistId === f.ids.w2)!;
      const { _id, _creationTime, ...rest } = yara;
      void _id; void _creationTime;
      const rita = await ctx.db.insert("songs", { ...rest, artistId: f.ids.r1, title: "Rita song" } as never);
      await ctx.db.patch(yara._id, { isrc: "USQA12655501", title: "Yara Demo " + X });
      // Give the intern songs.edit for this probe, so the duplicate check is reached.
      const intern = (await ctx.db.query("members").collect()).find((m) => m.role === "intern")!;
      await ctx.db.patch(intern._id, { capabilityOverrides: ["+songs.edit"] } as never);
      return { rita };
    });
    const r = await thrown(as(f.t, "intern").mutation(api.songs.update, { id: ids.rita, isrc: "USQA12655501" } as never));
    expect(r.text).not.toMatch(CONTACT);
  });

  it("gearCheckout.checkOut already out, and the roomBlocks clash label", async () => {
    const f = await setup();
    const ids = await f.t.run(async (ctx) => {
      const eq = await ctx.db.insert("equipment", { orgId: ORG, name: "U47 " + X, category: "mic", status: "available", purchaseCents: 100, currentValueCents: 100 } as never);
      await ctx.db.insert("gearCheckouts", { orgId: ORG, equipmentId: eq, equipmentName: "U47", holderKind: "client", holderLabel: "Holder " + X, outAt: Date.now(), outBy: "u_owner" } as never);
      const org = (await ctx.db.query("orgs").collect()).find((o) => o.orgId === ORG)!;
      await ctx.db.patch(org._id, { bookingFeatures: { ...((org as { bookingFeatures?: object }).bookingFeatures ?? {}), roomBlocks: true } } as never);
      const blockId = await ctx.db.insert("roomBlocks", { orgId: ORG, roomId: f.roomId, startTime: f.start + 5 * 86_400_000, endTime: f.start + 5 * 86_400_000 + 3600_000, granularity: "day", label: "Block " + X, hourlyRateCents: 1000, valueCents: 1000 } as never);
      const intern = (await ctx.db.query("members").collect()).find((m) => m.role === "intern")!;
      await ctx.db.patch(intern._id, { capabilityOverrides: ["+equipment.edit", "+rooms.edit"] });
      return { eq, blockId };
    });
    const gearArgs = { equipmentId: ids.eq, holder: { kind: "client", label: "x" } } as never;
    const ownerGear = await thrown(f.owner.mutation(api.gearCheckout.checkOut, gearArgs));
    expect(ownerGear.text).toMatch(/already checked out to Holder/);
    expect(ownerGear.text).toMatch(CONTACT);
    const internGear = await thrown(as(f.t, "intern").mutation(api.gearCheckout.checkOut, gearArgs));
    expect(internGear.text).toMatch(/already checked out/);
    expect(internGear.text).not.toMatch(/CAPABILITY_DENIED/);
    expect(internGear.text).not.toMatch(CONTACT);
    expect((internGear.err as { data?: { code?: string } })?.data?.code).toBe("ALREADY_OUT");

    const block = (await f.t.run((ctx) => ctx.db.get(ids.blockId))) as { startTime: number };
    const day = new Date(block.startTime).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
    const blockArgs = { roomId: f.roomId, granularity: "day", startDate: day, endDate: day, label: "Probe" } as never;
    const internBlock = await thrown(as(f.t, "intern").mutation(api.roomBlocks.create, blockArgs));
    expect(internBlock.text).toMatch(/already blocked|booked/);
    expect(internBlock.text).not.toMatch(/CAPABILITY_DENIED/);
    expect(internBlock.text).not.toMatch(CONTACT);
    const ownerBlock = await thrown(f.owner.mutation(api.roomBlocks.create, blockArgs));
    expect(ownerBlock.text).toMatch(/already blocked then \("Block/);
    expect(ownerBlock.text).toMatch(CONTACT);
    expect(internBlock.text).not.toMatch(CONTACT);
  });
});

describe("phone boundaries and shared contacts", () => {
  it("a digit run glued to letters is left alone; QA's formats still scrub", () => {
    const w = { source: "visitor_qr", email: "yara.walk@walkin-qa.test", phone: "555-0177" };
    for (const s of ["jd7k5550177m2x", "kg2m5550199zz1", "USQA15550177", "abc555-0177", "555-0177abc"]) {
      expect(scrubWalkInText(s, w)).toBe(s);
    }
    const ten = { source: "visitor_qr", phone: "415-555-0142" };
    for (const s of ["jd7k5550142m2x"]) expect(scrubWalkInText(s, ten)).toBe(s);
    const forms = ["(555) 0177", "555 0177", "5550177", "(555)0177", "555.0177", "555-0177", "+1 555 0177", "15550177", "+15550177", "555/0177", "555 0177 ext 12", "call: 555-0177."];
    for (const s of forms) expect([s, scrubWalkInText(s, w)]).toEqual([s, s.replace(/(\+?1[ ]?)?\(?555[ ./()-]*0177\)?/, "[hidden]")]);
    expect(scrubWalkInText("https://x.test/?e=yara.walk%40walkin-qa.test", w)).toBe("https://x.test/?e=[hidden]");
    expect(scrubWalkInText("local 555-0142", ten)).toBe("local [hidden]");
    for (const s of ["555-01770", "9555-0177", "INV-0042", "$1,555.00"]) expect(scrubWalkInText(s, w)).toBe(s);
    expect(phonePatterns("555-0177")).toHaveLength(1);
  });

  it("compiled matcher equals the per-contact scrub on random strings", () => {
    const phones = ["555-0177", "(555) 0142", "415-555-0142", "+1 415 555 0199", "14155550100", "0177", "5550177"];
    const emails = ["yara.walk@walkin-qa.test", "Zelda.Quill@walkin-qa.test", "abc", "a.b@c.d"];
    const pieces = ["555", "0177", "0142", "0199", "0100", "1", "+1", "(", ")", "-", " ", ".", "/", " / ", "a", "Z", "@", "%40",
      "yara.walk", "walkin-qa.test", "yara-walk-walkin-qa-test", "[hidden]", "F1", "7", "_", "https://x.test/?e=", ","];
    const rnd = (n: number) => Math.floor(Math.random() * n);
    for (let t = 0; t < 5000; t++) {
      const set = { emails: emails.filter(() => rnd(2) === 0), phones: phones.filter(() => rnd(3) === 0) };
      let s = "";
      for (let k = 0, len = 1 + rnd(8); k < len; k++) s += pieces[rnd(pieces.length)];
      expect(scrubAgainstContactsFast(s, set)).toBe(scrubAgainstContacts(s, set));
    }
  });

  it("a real client sharing a walk-in's phone keeps their own phone; quotes elsewhere are still scrubbed", async () => {
    const f = await setup();
    const hana = await f.t.run(async (ctx) => {
      const rita = (await ctx.db.get(f.ids.r1))!;
      const { _id, _creationTime, ...rest } = rita;
      void _id; void _creationTime;
      const id = await ctx.db.insert("artists", { ...rest, name: "Hana Sharedline", email: "hana@client-qa.test", phone: "555-0142", notes: "Hana shares 555-0142 with Zelda" } as never);
      return id;
    });
    const intern = as(f.t, "intern");
    const list = (await intern.query(api.artists.list, {} as never)) as { _id: string; phone?: string; notes?: string }[];
    const row = list.find((a) => a._id === hana)!;
    expect(row.phone).toBe("555-0142");
    expect(row.notes).toBe("Hana shares [hidden] with Zelda");
    const got = (await intern.query(api.artists.get, { id: hana } as never)) as { phone?: string } | null;
    expect(got?.phone).toBe("555-0142");
    const owner = (await f.owner.query(api.artists.list, {} as never)) as { _id: string; phone?: string }[];
    expect(owner.find((a) => a._id === hana)?.phone).toBe("555-0142");
    const snap = await intern.query(api.sync.snapshot, { table: "artists", cursor: null, limit: 500 } as never);
    const docs = ((snap as { docs?: { _id: string; phone?: string }[]; page?: { _id: string; phone?: string }[] }).docs ??
      (snap as { page?: { _id: string; phone?: string }[] }).page ?? []) as { _id: string; phone?: string; source?: string }[];
    const h = docs.find((d) => d._id === hana);
    if (h) expect(h.phone).toBe("555-0142");
    for (const d of docs) if (d.source === "visitor_qr") expect(d.phone).toBeUndefined();
  });
});

describe("public builders come from convex/functions.ts", () => {
  it("no convex module outside functions.ts imports public query, mutation or action from _generated/server", () => {
    const root = path.resolve(__dirname);
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== "_generated") walk(p); continue; }
        if (!/\.ts$/.test(e.name) || /\.test\.ts$/.test(e.name)) continue;
        const rel = path.relative(root, p);
        if (rel === "functions.ts") continue;
        const src = fs.readFileSync(p, "utf8");
        for (const m of src.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+["'][^"']*_generated\/server["']/g)) {
          if (m[1]) continue;
          const names = m[2].split(",").map((x) => x.trim().split(/\s+as\s+/)[0].replace(/^type\s+/, ""));
          for (const n of names) if (["query", "mutation", "action"].includes(n)) bad.push(`${rel}: ${n}`);
        }
      }
    };
    walk(root);
    expect(bad).toEqual([]);
    });
});
