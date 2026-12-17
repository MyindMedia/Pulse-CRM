 
// QA #221 regression fixture (from QA re-check 98e02673). Test helper, not a convex function module (no exports of query/mutation).
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";

export const ORG = "pulse-demo";
export const SLUG = "demo-studio";
export const ROLES = ["owner", "manager", "engineer", "assistant_engineer", "artist_relations", "producer", "accountant", "intern"] as const;
export const as = (t: ReturnType<typeof convexTest>, role: string) => t.withIdentity({ subject: `u_${role}`, orgId: ORG, name: role });

export const W1 = { name: "Zelda Quillfeather", email: "zelda.quill@walkin-qa.test", phone: "555-0142" };
export const W2 = { name: "Yara Walkbook", email: "yara.walk@walkin-qa.test", phone: "555-0177" };
export const R1 = { name: "Rita Realclient", email: "rita.real@client-qa.test", phone: "555-0211" };   // source booking, then checks in
export const R2 = { name: "Marco Manualadd", email: "marco.manual@client-qa.test", phone: "555-0222" }; // added by hand (no source), then checks in
export const R3 = { name: "Nadia Normalclient", email: "nadia.normal@client-qa.test", phone: "555-0233" }; // never checks in
export const TOKENS: Record<string, string[]> = {
  W1: ["Zelda", "Quillfeather", "walkin-qa.test", "zelda.quill", "555-0142", "5550142"],
  W2: ["Yara", "Walkbook", "yara.walk", "555-0177", "5550177"],
};

export async function setup() {
  const t = convexTest(schema);
  await t.run(async (ctx) => {
    await ctx.db.insert("orgs", { orgId: ORG, name: "Demo Studio", slug: SLUG, tier: "max", status: "active" } as never);
    for (const role of ROLES) {
      await ctx.db.insert("members", { orgId: ORG, name: role, role: role as never, email: `u_${role}@demo.test`, skills: [], clerkUserId: `u_${role}`, payType: "hourly", payRateCents: 4500 } as never);
    }
  });
  const owner = as(t, "owner");
  const reg = (p: { name: string; email: string; phone: string }, purpose?: string) =>
    t.mutation(api.visitors.register, { slug: SLUG, termsAccepted: true, name: p.name, email: p.email, phone: p.phone, purpose });
  // walk-ins
  await reg(W1, "tour");
  await reg(W2, "tour");
  // real clients
  const r1 = await owner.mutation(api.artists.create, { name: R1.name, type: "artist", email: R1.email, phone: R1.phone, source: "booking" });
  const r2 = await owner.mutation(api.artists.create, { name: R2.name, type: "artist", email: R2.email, phone: R2.phone }); // Add-client dialog passes no source
  const r3 = await owner.mutation(api.artists.create, { name: R3.name, type: "artist", email: R3.email, phone: R3.phone, source: "import" });
  await reg(R1);
  await reg(R2);
  const ids = await t.run(async (ctx) => {
    const all = await ctx.db.query("artists").collect();
    const byEmail = (e: string) => all.find((a) => a.email === e)!;
    return { w1: byEmail(W1.email)._id, w2: byEmail(W2.email)._id, r1, r2, r3 };
  });
  // W2 goes on to have a booking, an invoice, a project, a song, a conversation (a walk-in who became a customer, still source visitor_qr)
  const roomId = await owner.mutation(api.rooms.create, { name: "Studio A", hourlyRateCents: 7500 });
  const start = Date.now() + 86_400_000;
  const { sessionId } = await owner.mutation(api.sessions.create, {
    title: "Yara tracking day", artistId: ids.w2, serviceType: "mixing", roomId, startTime: start, endTime: start + 2 * 3_600_000, rateCents: 40000, depositCents: 10000,
  } as never);
  const songId = await owner.mutation(api.songs.create, { title: "Yara Demo", artistId: ids.w2, kind: "single" } as never);
  const invoiceId = await owner.mutation(api.invoices.create, { artistId: ids.w2, sessionId, lineItems: [{ label: "Tracking", amountCents: 40000 }] } as never);
  const projectId = await owner.mutation(api.projects.create, { name: "Yara EP", songId } as never);
  await t.run(async (ctx) => {
    for (const [artistId, body] of [[ids.w1, "Hi it's Zelda Quillfeather, call me 555-0142"], [ids.w2, "Yara Walkbook here, yara.walk@walkin-qa.test"]] as const) {
      await ctx.db.insert("clientMessages", { orgId: ORG, artistId, direction: "in", subject: "hello", body, channel: "sms", status: "received" } as never);
      await ctx.db.insert("messageThreads", { orgId: ORG, artistId } as never);
    }
  });

  // bookedContact on the walk-in's session, plus notes quoting the phone
  await t.run(async (ctx) => {
    await ctx.db.patch(sessionId, { bookedContact: { email: W2.email, phone: W2.phone }, notes: "Yara asked us to call (555) 0177 or yara.walk@walkin-qa.test", engineerId: (await ctx.db.query("members").collect()).find((m) => m.role === "intern")!._id } as never);
  });
  const internMember = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.role === "intern")!._id);
  const artifactId = await t.run(async (ctx) => {
    await ctx.db.insert("shifts", { orgId: ORG, memberId: internMember, startTime: start - 3_600_000, endTime: endTimeOf(start), kind: "session", sessionId, status: "scheduled" } as never);
    // notifications: linked to the walk-in session, and unlinked but addressed to the walk-in
    await ctx.db.insert("notifications", { orgId: ORG, channel: "email", recipient: W2.email, subject: "See you tomorrow", body: "Hi Yara, confirm at yara.walk@walkin-qa.test", kind: "booking.confirmed", sessionId, status: "sent" } as never);
    await ctx.db.insert("notifications", { orgId: ORG, channel: "sms", recipient: "555-0142", subject: "Reminder", body: "Zelda, reply YES to 555-0142", kind: "reminder", status: "sent" } as never);
    await ctx.db.insert("notifications", { orgId: ORG, channel: "email", recipient: R1.email, subject: "Rita reminder", body: "Hi Rita", kind: "reminder", status: "sent" } as never);
    await ctx.db.insert("waitlistEntries", { orgId: ORG, artistId: ids.w1, priority: "standard", status: "waiting", createdAt: Date.now(), note: "call zelda" } as never);
    await ctx.db.insert("waitlistEntries", { orgId: ORG, artistId: ids.r1, priority: "standard", status: "waiting", createdAt: Date.now() } as never);
    await ctx.db.insert("opsActions", { orgId: ORG, type: "convert_lead", priority: "medium", title: "Follow up with Zelda at zelda.quill@walkin-qa.test", rationale: "walk-in lead", entityType: "artist", entityId: ids.w1, payload: { kind: "email", to: W1.email, subject: "Come back", body: "Hi Zelda, reach us at 555-0142", notifyKind: "lead" }, status: "proposed", autonomy: false, source: "rule", dedupeKey: "a", createdAt: Date.now() } as never);
    await ctx.db.insert("opsActions", { orgId: ORG, type: "payment_reminder", priority: "medium", title: "Nudge", rationale: "x", payload: { kind: "email", to: W2.email, subject: "Pay", body: "Call 555-0177", notifyKind: "pay" }, status: "proposed", autonomy: false, source: "rule", dedupeKey: "b", createdAt: Date.now() } as never);
    const artifactId = await ctx.db.insert("aiArtifacts", { orgId: ORG, kind: "lead_followup", sessionId, title: "Follow up Yara", summary: "draft", body: "Yara can be reached at yara.walk@walkin-qa.test or 555-0177", emailDraft: { to: W2.email, subject: "Hi Yara", body: "Your number 555-0177 is on file" }, source: "fallback", status: "ready", generatedAt: Date.now() } as never);
    const runId = await ctx.db.insert("agentRuns", { orgId: ORG, initiatedBy: "user", runType: "chat", status: "completed", prompt: "who is Zelda?", summary: "Zelda Quillfeather, zelda.quill@walkin-qa.test, 555-0142" } as never);
    await ctx.db.insert("agentMessages", { orgId: ORG, runId, role: "assistant", body: "Zelda's email is zelda.quill@walkin-qa.test and phone 555-0142" } as never);
    await ctx.db.insert("agentInsights", { orgId: ORG, title: "Walk-in follow-up", severity: "info", explanation: "Yara Walkbook (555-0177) hasn't booked", status: "active", createdAt: Date.now() } as never);
    await ctx.db.insert("agentApprovals", { orgId: ORG, actionType: "send_email", title: "Email Zelda", explanation: "Send to zelda.quill@walkin-qa.test", proposedPayload: { to: W1.email, body: "Hi, call 555-0142" }, riskLevel: "low", status: "pending", createdAt: Date.now() } as never);
    return artifactId;
  });

  // ---- free text planted with the walk-in's email / phone (re-check 98e02673)
  const internId = internMember;
  const planted = await t.run(async (ctx) => {
    const TXT = "reach Yara at (555) 0177 or yara.walk@walkin-qa.test";
    await ctx.db.patch(sessionId, {
      title: "Yara tracking day " + TXT,
      notes: "Yara asked us to call (555) 0177 or yara.walk@walkin-qa.test",
      customService: "Custom " + TXT,
      declineReason: "Declined: " + TXT,
      gearRequestNote: "Gear: " + TXT,
      serviceType: "custom",
      engineerRequestStatus: "pending",
      engineerId: internId,
    } as never);
    await ctx.db.insert("sessionNotes", { orgId: ORG, sessionId, body: "Staff note: " + TXT, authorClerkUserId: "u_owner", authorName: "owner", createdAt: Date.now() } as never);
    await ctx.db.insert("engineeringLogs", { orgId: ORG, sessionId, signalChains: [], notes: "Recall: " + TXT, updatedAt: Date.now() } as never);
    await ctx.db.patch(songId, { title: "Yara Demo " + TXT, brief: "Brief: " + TXT, referenceTracks: [{ title: "Ref " + TXT, url: "https://example.test/ref", note: "Note " + TXT }] } as never);
    await ctx.db.patch(projectId, { name: "Yara EP " + TXT, notes: "Project notes: " + TXT } as never);
    await ctx.db.insert("projectTasks", { orgId: ORG, projectId, title: "Call Yara " + TXT, done: false, sortOrder: 0, createdAt: Date.now() } as never);
    // real client session (Rita) whose notes mention times, prices, invoice numbers, and ALSO the walk-in's phone
    const ritaSession = await ctx.db.insert("sessions", {
      orgId: ORG, title: "Rita mix INV-0042 at 5:55 PM, $150 deposit", artistId: ids.r1, serviceType: "mixing", roomId,
      startTime: start + 86_400_000, endTime: start + 86_400_000 + 3_600_000, status: "confirmed", rateCents: 15000, depositCents: 5000, depositPaid: false, intakeCompleted: false,
      notes: "Rita paid INV-0042, $1,555.00 at 10:30. Studio line 555-0199. Also knows Yara (555) 0177.",
    } as never);
    await ctx.db.insert("sessionNotes", { orgId: ORG, sessionId: ritaSession, body: "Rita note INV-0042 at 5:55 PM $150", authorClerkUserId: "u_owner", authorName: "owner", createdAt: Date.now() } as never);
    // walk-in session notes with format variants
    const fmtSession = await ctx.db.insert("sessions", {
      orgId: ORG, title: "Formats", artistId: ids.w2, serviceType: "mixing", roomId,
      startTime: start + 2 * 86_400_000, endTime: start + 2 * 86_400_000 + 3_600_000, status: "confirmed", rateCents: 1000, depositCents: 0, depositPaid: false, intakeCompleted: false,
      notes: "F1 (555) 0177 | F2 555 0177 | F3 5550177 | F4 (555)0177 | F5 555.0177 | F6 555-0177 | F7 +1 555 0177 | F8 YARA.WALK@WALKIN-QA.TEST | F9 https://x.test/?e=yara.walk%40walkin-qa.test | F10 15550177 | F11 555-01770 | F12 9555-0177 | F13 555 0177 ext 12",
    } as never);
    // waitlist note with contact
    const wl = (await ctx.db.query("waitlistEntries").collect()).find((w) => w.artistId === ids.w1);
    if (wl) await ctx.db.patch(wl._id, { note: "call Zelda 555-0142 or zelda.quill@walkin-qa.test" } as never);
    // invoice line label with contact (intern denied invoices anyway)
    await ctx.db.patch(invoiceId, { lineItems: [{ label: "Tracking " + TXT, amountCents: 40000 }] } as never);
    return { ritaSession, fmtSession };
  });
  return { t, owner, ids, roomId, sessionId, start, songId, invoiceId, projectId, artifactId, ritaSession: planted.ritaSession, fmtSession: planted.fmtSession };
}
function endTimeOf(start: number) { return start + 2 * 3_600_000; }
export type Fx = Awaited<ReturnType<typeof setup>>;

export async function dump(name: string, data: unknown) {
  // QA's evidence sink, when one is listening; regression runs have none.
  try {
    await fetch(`http://127.0.0.1:3599/${name}`, { method: "POST", body: JSON.stringify(data, null, 1) });
  } catch { /* no sink */ }
}
export function leaks(v: unknown, who: "W1" | "W2" | "both" = "both"): string[] {
  const s = JSON.stringify(v ?? null) ?? "";
  const toks = who === "both" ? [...TOKENS.W1, ...TOKENS.W2] : TOKENS[who];
  return toks.filter((x) => s.includes(x));
}
