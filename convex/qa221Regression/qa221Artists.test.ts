/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- QA regression scripts kept as QA wrote them. */
// QA ONLY (PR #221 verification) - NOT COMMITTED.
import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, ROLES, W1, W2, R1, R2, R3, leaks, dump } from "./qa221Fixture";

describe("QA221 artists surface per role", () => {
  it("matrix", async () => {
    const f = await setup();
    const { t, ids } = f;
    const report: Record<string, any> = { ids, roles: {} };
    const names = (rows: any[]) => rows.map((r) => r.name).sort();
    // what is in the table for the record
    report.rows = await t.run(async (ctx) => (await ctx.db.query("artists").collect()).map((a) => ({ name: a.name, source: a.source, tags: a.tags, email: a.email })));
    for (const role of ROLES) {
      const u = as(t, role);
      const r: Record<string, any> = {};
      const list = await u.query(api.artists.list, {});
      r.list = names(list); r.listLeaks = leaks(list);
      r.listPayloadFields = list[0] ? Object.keys(list[0]) : [];
      r.roster = names(await u.query(api.artists.roster, {}));
      r.counts = await u.query(api.artists.counts, {});
      r.search = {};
      for (const [label, term] of Object.entries({ W1name: "Zelda", W1surname: "Quillfeather", W1email: "zelda.quill@walkin-qa.test", W1emailPart: "walkin-qa", W1phone: "555-0142", W2name: "Yara", R1name: "Rita", R2name: "Marco", R2email: R2.email, R2phone: R2.phone })) {
        const rows = await u.query(api.artists.list, { search: term });
        r.search[label] = { n: rows.length, names: names(rows), leaks: leaks(rows) };
      }
      r.byStatusLead = names(await u.query(api.artists.list, { status: "lead" }));
      r.get = {};
      for (const [k, id] of Object.entries(ids)) {
        let g: any;
        try { g = await u.query(api.artists.get, { id: id as never }); } catch (e) { g = { ERROR: String(e).slice(0, 120) }; }
        r.get[k] = g === null ? "null" : g?.ERROR ? g.ERROR : { name: g.artist?.name ?? g.name, email: g.artist?.email ?? g.email, phone: g.artist?.phone ?? g.phone, keys: Object.keys(g) };
      }
      report.roles[role] = r;
    }
    await dump("artists-98e0", report);
    expect(true).toBe(true);
  });
});
