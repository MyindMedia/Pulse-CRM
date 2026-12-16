/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY (PR #221 re-check 4e072c7) - NOT COMMITTED.
import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";

const ORG = "pulse-demo";
const SLUG = "demo-studio";
const ROLES = ["owner", "manager", "engineer", "assistant_engineer", "artist_relations", "producer", "accountant", "intern"] as const;
const as = (t: ReturnType<typeof convexTest>, role: string) => t.withIdentity({ subject: `u_${role}`, orgId: ORG, name: role });

async function setup() {
  const t = convexTest(schema);
  await t.run(async (ctx) => {
    await ctx.db.insert("orgs", { orgId: ORG, name: "Demo Studio", slug: SLUG, tier: "max", status: "active" } as never);
    for (const role of ROLES) {
      await ctx.db.insert("members", { orgId: ORG, name: role, role: role as never, email: `u_${role}@demo.test`, skills: [], clerkUserId: `u_${role}`, payType: "hourly", payRateCents: 4500 } as never);
    }
  });
  return t;
}

describe("QA221 recheck 4e072c7", () => {
  it("M1: sourceless client stays visible; case/whitespace match; phone does not match; walk-in still hidden; money dropped; mirror agrees", async () => {
    const t = await setup();
    const owner = as(t, "owner");
    const intern = as(t, "intern");
    const assistant = as(t, "assistant_engineer");
    const accountant = as(t, "accountant");

    // 1. Hand-added (no source), same email
    const marcoId = await owner.mutation(api.artists.create, { name: "Marco Manualadd", type: "artist", email: "marco.manual@client-qa.test", phone: "555-0222" });
    await t.mutation(api.visitors.register, { slug: SLUG, termsAccepted: true, name: "Marco Manualadd", email: "marco.manual@client-qa.test", phone: "555-0222" });
    const marcoAfter = await t.run(async (ctx) => ctx.db.get(marcoId));
    expect(marcoAfter!.source).toBeUndefined();
    expect(marcoAfter!.tags).toContain("Visitor");

    const internGetMarco = await intern.query(api.artists.get, { id: marcoId });
    expect(internGetMarco).not.toBeNull();
    expect(internGetMarco!.name).toBe("Marco Manualadd");
    expect(internGetMarco!.email).toBe("marco.manual@client-qa.test");
    expect(internGetMarco!.phone).toBe("555-0222");
    expect("lifetimeValueCents" in internGetMarco!).toBe(false);
    const internList = await intern.query(api.artists.list, {});
    expect(internList.some((r) => r._id === marcoId)).toBe(true);
    const internMarcoRow = internList.find((r) => r._id === marcoId)!;
    expect("lifetimeValueCents" in internMarcoRow).toBe(false);

    // 2. Existing mixed-case + whitespace email, check-in with different case/whitespace
    const mixedId = await t.run(async (ctx) =>
      ctx.db.insert("artists", {
        orgId: ORG, name: "Casey Mixed", type: "artist",
        email: "  Casey.Mixed@Studio.TEST  ", phone: "555-0333",
        genres: [], tags: [], status: "active", lifetimeValueCents: 12_000,
        sessionCount: 2, reliability: "solid",
      } as never),
    );
    await t.mutation(api.visitors.register, { slug: SLUG, termsAccepted: true, name: "Casey Mixed", email: "CASEY.mixed@studio.test" });
    const mixedAfter = await t.run(async (ctx) => ctx.db.get(mixedId));
    expect(mixedAfter!.source).toBeUndefined();
    expect(mixedAfter!.tags).toContain("Visitor");
    const internCasey = await intern.query(api.artists.get, { id: mixedId });
    expect(internCasey?.name).toBe("Casey Mixed");
    expect(internCasey?.email).toBe("  Casey.Mixed@Studio.TEST  ");
    expect(internCasey?.phone).toBe("555-0333");
    // no second row created
    const caseyRows = await t.run(async (ctx) =>
      (await ctx.db.query("artists").collect()).filter((a) => a.name === "Casey Mixed"),
    );
    expect(caseyRows).toHaveLength(1);

    // 3. Phone-only: different email, same phone should NOT match (code matches on email only)
    const phoneId = await owner.mutation(api.artists.create, { name: "Pia Phoneonly", type: "artist", email: "pia.phone@client-qa.test", phone: "555-0444", source: "import" });
    await t.mutation(api.visitors.register, { slug: SLUG, termsAccepted: true, name: "Pia Walkin", email: "pia.walk@walkin-qa.test", phone: "555-0444" });
    const piaAfter = await t.run(async (ctx) => ctx.db.get(phoneId));
    expect(piaAfter!.source).toBe("import");
    expect(piaAfter!.tags).not.toContain("Visitor");
    const walkPia = await t.run(async (ctx) =>
      (await ctx.db.query("artists").collect()).find((a) => a.email === "pia.walk@walkin-qa.test"),
    );
    expect(walkPia).toBeTruthy();
    expect(walkPia!.source).toBe("visitor_qr");
    expect(walkPia!._id).not.toEqual(phoneId);
    // intern still sees original Pia, not the new walk-in
    expect((await intern.query(api.artists.get, { id: phoneId }))?.name).toBe("Pia Phoneonly");
    expect(await intern.query(api.artists.get, { id: walkPia!._id })).toBeNull();
    const internNames = (await intern.query(api.artists.list, {})).map((r) => r.name).sort();
    expect(internNames).toContain("Pia Phoneonly");
    expect(internNames).not.toContain("Pia Walkin");

    // 4. True new walk-in hidden; owner + assistant unchanged
    await t.mutation(api.visitors.register, { slug: SLUG, termsAccepted: true, name: "Zelda Quillfeather", email: "zelda.quill@walkin-qa.test", phone: "555-0142" });
    const zelda = await t.run(async (ctx) =>
      (await ctx.db.query("artists").collect()).find((a) => a.email === "zelda.quill@walkin-qa.test")!,
    );
    expect(zelda.source).toBe("visitor_qr");
    expect(await intern.query(api.artists.get, { id: zelda._id })).toBeNull();
    expect((await intern.query(api.artists.list, {})).some((r) => r.name === "Zelda Quillfeather")).toBe(false);
    expect((await intern.query(api.artists.roster, {})).some((r) => r.name === "Zelda Quillfeather")).toBe(false);
    const internSearch = await intern.query(api.artists.list, { search: "Zelda" });
    expect(internSearch).toHaveLength(0);
    expect(JSON.stringify(internSearch)).not.toContain("Zelda");

    for (const role of ["owner", "assistant_engineer"] as const) {
      const u = as(t, role);
      const got = await u.query(api.artists.get, { id: zelda._id });
      expect(got?.name).toBe("Zelda Quillfeather");
      expect(got?.email).toBe("zelda.quill@walkin-qa.test");
      expect(got?.phone).toBe("555-0142");
      expect((await u.query(api.artists.list, {})).some((r) => r._id === zelda._id)).toBe(true);
    }

    // 5. Money: intern/assistant drop the field; owner and accountant keep a number
    const ownerGet = await owner.query(api.artists.get, { id: mixedId });
    const acctGet = await accountant.query(api.artists.get, { id: mixedId });
    const asstGet = await assistant.query(api.artists.get, { id: mixedId });
    expect(ownerGet!.lifetimeValueCents).toBe(12_000);
    expect(acctGet!.lifetimeValueCents).toBe(12_000);
    expect("lifetimeValueCents" in asstGet!).toBe(false);
    const ownerRow = (await owner.query(api.artists.list, {})).find((r) => r._id === mixedId)!;
    const internCaseyRow = (await intern.query(api.artists.list, {})).find((r) => r._id === mixedId)!;
    expect(ownerRow.lifetimeValueCents).toBe(12_000);
    expect("lifetimeValueCents" in internCaseyRow).toBe(false);

    // 6. Mirror: intern snapshot/pull include sourceless clients, drop walk-ins
    const internSnap: any = await intern.query(api.sync.snapshot, { table: "artists", limit: 100 } as never);
    const internSnapNames = internSnap.docs.map((d: any) => d.name).sort();
    expect(internSnapNames).toEqual(expect.arrayContaining(["Marco Manualadd", "Casey Mixed", "Pia Phoneonly"]));
    expect(internSnapNames).not.toContain("Zelda Quillfeather");
    expect(internSnapNames).not.toContain("Pia Walkin");
    const internMarcoSnap = internSnap.docs.find((d: any) => d.name === "Marco Manualadd");
    expect(internMarcoSnap.email).toBe("marco.manual@client-qa.test");
    expect(internMarcoSnap.phone).toBe("555-0222");
    expect(internMarcoSnap.source).toBeUndefined();

    const internPull: any = await intern.query(api.sync.pullChanges, { cursor: null, limit: 500 } as never);
    const pullArtists = internPull.changes.filter((c: any) => c.table === "artists").map((c: any) => c.doc?.name);
    expect(pullArtists).toEqual(expect.arrayContaining(["Marco Manualadd", "Casey Mixed", "Pia Phoneonly"]));
    expect(pullArtists).not.toContain("Zelda Quillfeather");
    expect(pullArtists).not.toContain("Pia Walkin");

    const ownerSnap: any = await owner.query(api.sync.snapshot, { table: "artists", limit: 100 } as never);
    const ownerNames = ownerSnap.docs.map((d: any) => d.name);
    expect(ownerNames).toEqual(expect.arrayContaining(["Zelda Quillfeather", "Pia Walkin", "Marco Manualadd"]));
  });
});
