/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- QA regression scripts kept as QA wrote them. */
// QA ONLY (PR #221 verification) - NOT COMMITTED.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump, ORG } from "./qa221Fixture";
it("agency viewers acting in the studio", async () => {
  const f = await setup();
  const { t } = f;
  const out: any = {};
  await t.run(async (ctx) => {
    const org = (await ctx.db.query("orgs").first())!;
    await ctx.db.patch(org._id, { agencyId: "ag1" } as never);
    for (const role of ["owner", "admin", "staff", "billing"]) {
      await ctx.db.insert("agencyMembers", { agencyId: "ag1", clerkUserId: `ag_${role}`, email: `${role}@ag.test`, name: role, role: role as never, status: "active", invitedAt: 1 } as never);
      await ctx.db.insert("agencyWorkspaceSelections", { agencyId: "ag1", clerkUserId: `ag_${role}`, orgId: ORG, updatedAt: 1 } as never);
    }
    await ctx.db.insert("agencyMemberScopes", { agencyMemberId: (await ctx.db.query("agencyMembers").collect()).find((m) => m.role === "staff")!._id, agencyId: "ag1", subAccountOrgId: ORG } as never);
  });
  for (const role of ["owner", "admin", "staff", "billing"]) {
    const u = t.withIdentity({ subject: `ag_${role}`, name: role });
    const o: any = {};
    try { const l = await u.query(api.artists.list, {}); o.list = l.map((a: any) => a.name).sort(); o.counts = await u.query(api.artists.counts, {}); }
    catch (e) { o.err = String(e).slice(0, 140); }
    out[role] = o;
  }
  await dump("agency-98e0", out);
  expect(1).toBe(1);
});
