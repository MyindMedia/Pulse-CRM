/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- QA regression scripts kept as QA wrote them. */
// QA ONLY - NOT COMMITTED. Targeted calls of queries the generic audit could not fill, plus mutations that return data.
import { it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { setup, as, dump } from "./qa221Fixture";

const CONTACT = /(zelda\.quill|yara\.walk|walkin-qa|\(?555\)?[ .-]?01[ .-]?[47][27])/i;
function hits(v: unknown): string[] {
  const out: string[] = [];
  const walk = (x: any, p: string) => {
    if (typeof x === "string") { if (CONTACT.test(x)) out.push(`${p}="${x.slice(0, 110)}"`); }
    else if (Array.isArray(x)) x.forEach((y, i) => walk(y, `${p}[${i}]`));
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) walk(y, `${p}.${k}`);
  };
  walk(v, "");
  return out;
}

it("sweep", async () => {
  const f = await setup();
  const { t, ids } = f;
  const extra = await t.run(async (ctx) => {
    const run = (await ctx.db.query("agentRuns").first())!;
    return { runId: run._id };
  });
  const out: any = {};
  for (const role of ["owner", "artist_relations", "intern"]) {
    const u = as(t, role);
    const o: any = {};
    const call = async (k: string, p: Promise<any>) => { try { const r = await p; o[k] = { hits: hits(r), sample: JSON.stringify(r)?.slice(0, 260) }; } catch (e) { o[k] = { err: String(e).slice(0, 110) }; } };
    await call("agent.getRun", u.query(api.agent.getRun, { id: extra.runId } as never));
    await call("agent.mergedDraftEmail", u.query(api.agent.mergedDraftEmail, { artifactId: f.artifactId } as never));
    await call("aiArtifacts.get", u.query(api.aiArtifacts.get, { id: f.artifactId } as never));
    await call("arrivalPrep.brief", u.query(api.arrivalPrep.brief, { sessionId: f.sessionId } as never));
    await call("opportunities.get?", Promise.resolve(null));
    await call("sessionDetail.extras", u.query(api.sessionDetail.extras, { sessionId: f.sessionId } as never));
    await call("clientContacts.list?", Promise.resolve(null));
    await call("messages.thread?", Promise.resolve(null));
    await call("bookingRequests.pending", u.query(api.bookingRequests.pending, {} as never));
    await call("invoicePay.get", u.query(api.invoicePay.get, { id: f.invoiceId } as never));
    await call("today.today", u.query(api.today.today, {} as never));
    await call("dashboard.overview", u.query(api.dashboard.overview, {} as never));
    await call("predictions.sessionRisk", u.query(api.predictions.sessionRisk, {} as never));
    await call("predictions.upcomingRisks", u.query(api.predictions.upcomingRisks, {} as never));
    await call("shifts.unstaffedSessions", u.query(api.shifts.unstaffedSessions, {} as never));
    await call("shifts.listRange", u.query(api.shifts.listRange, { from: f.start - 86400000 * 3, to: f.start + 86400000 * 3 } as never));
    await call("notifications.activityFeed", u.query(api.notifications.activityFeed, {} as never));
    await call("activity.recent", u.query(api.activity.recent, { limit: 50 } as never));
    await call("reviews.forSession", u.query(api.reviews.forSession, { sessionId: f.sessionId } as never));
    await call("rightsExport.packet", u.query(api.rightsExport.packet, { artistId: ids.w2 } as never));
    await call("memberships?", Promise.resolve(null));
    out[role] = o;
  }
  await dump("sweep-98e0", out);
  expect(1).toBe(1);
});
