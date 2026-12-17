// QA #221 M2 (Lawrence, 2026-12-16): walk-in visitor contacts (source
// visitor_qr) stay away from callers without visitors.read everywhere, not
// only on Clients. Names on sessions, songs and Messages stay visible.
import { describe, it, expect, beforeEach } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const ORG = "org1";
const W_EMAIL = "zelda.walk@walkin.test";
const W_PHONE = "555-0142";
const W_NAME = "Zelda Walkin";
const R_EMAIL = "rita@studio.test";
const R_PHONE = "555-0300";

describe("walk-in contacts are hidden from interns everywhere", () => {
  let t: ReturnType<typeof convexTest>;
  let walkIn: Id<"artists">;
  let real: Id<"artists">;
  let wSession: Id<"sessions">;
  let wSong: Id<"songs">;
  let wArtifact: Id<"aiArtifacts">;

  beforeEach(async () => {
    t = convexTest(schema);
    const ids = await t.run(async (ctx) => {
      await ctx.db.insert("orgs", { orgId: ORG, name: "S", slug: "studio", tier: "growth", status: "active" });
      await ctx.db.insert("members", { orgId: ORG, name: "Owner", role: "owner", clerkUserId: "u1", skills: [] });
      await ctx.db.insert("members", { orgId: ORG, name: "Intern", role: "intern", clerkUserId: "u2", skills: [] });
      await ctx.db.insert("members", { orgId: ORG, name: "Front desk", role: "artist_relations", clerkUserId: "u3", skills: [] });
      const walkIn = await ctx.db.insert("artists", {
        orgId: ORG, name: W_NAME, type: "other", email: W_EMAIL, phone: W_PHONE,
        genres: [], tags: ["Visitor"], status: "lead", lifetimeValueCents: 0, sessionCount: 0,
        reliability: "solid", source: "visitor_qr",
      });
      const real = await ctx.db.insert("artists", {
        orgId: ORG, name: "Rita Real", type: "artist", email: R_EMAIL, phone: R_PHONE,
        genres: [], tags: [], status: "active", lifetimeValueCents: 0, sessionCount: 1,
        reliability: "solid", source: "web_booking",
      });
      const roomId = await ctx.db.insert("rooms", {
        orgId: ORG, name: "Studio A", roomType: "Live room", status: "available", hourlyRateCents: 10000,
      });
      const internMember = (await ctx.db.query("members").collect()).filter((m) => m.orgId === ORG);
      const internId = internMember.find((m) => m.role === "intern")!._id;
      const wSong = await ctx.db.insert("songs", {
        orgId: ORG, title: "Zelda Demo", artistId: walkIn, kind: "single", stage: "mixing", moodTags: [], referenceTracks: [], revisionsIncluded: 3, revisionsUsed: 0,
      });
      const wSession = await ctx.db.insert("sessions", {
        orgId: ORG, title: "Zelda tracking", artistId: walkIn, serviceType: "recording", roomId, songId: wSong,
        startTime: Date.now() + 86_400_000, endTime: Date.now() + 86_400_000 + 7_200_000,
        status: "confirmed", rateCents: 20000, depositCents: 5000, depositPaid: true, intakeCompleted: false,
        engineerId: internId,
        bookedContact: { email: W_EMAIL, phone: W_PHONE },
      });
      await ctx.db.insert("clientMessages", {
        orgId: ORG, artistId: walkIn, direction: "in", subject: "hello",
        body: `Hi it's ${W_NAME}, call me ${W_PHONE} or ${W_EMAIL}`, channel: "sms", status: "received",
      });
      await ctx.db.insert("clientMessages", {
        orgId: ORG, artistId: real, direction: "in", subject: "hi",
        body: `Rita here, ${R_PHONE}`, channel: "sms", status: "received",
      });
      await ctx.db.insert("notifications", {
        orgId: ORG, channel: "email", recipient: W_EMAIL, subject: "Reminder",
        body: `See you tomorrow, ${W_EMAIL}`, kind: "session.reminder_24h", status: "simulated", sessionId: wSession,
      });
      await ctx.db.insert("notifications", {
        orgId: ORG, channel: "sms", recipient: R_PHONE, subject: "Reminder",
        body: "See you tomorrow", kind: "session.reminder_24h", status: "simulated",
      });
      await ctx.db.insert("waitlistEntries", {
        orgId: ORG, artistId: walkIn, roomId, serviceType: "recording",
        priority: "standard", status: "waiting", createdAt: Date.now(),
      });
      await ctx.db.insert("opsActions", {
        orgId: ORG, type: "convert_lead", priority: "medium", title: `Follow up with ${W_NAME}`,
        rationale: "lead", entityType: "artist", entityId: walkIn,
        payload: { kind: "email", to: W_EMAIL, subject: "Come back", body: `Reach us or call ${W_PHONE}`, notifyKind: "lead.followup" },
        status: "proposed", autonomy: false, source: "rule", dedupeKey: "convert_lead:z", createdAt: Date.now(),
      });
      const wArtifact = await ctx.db.insert("aiArtifacts", {
        orgId: ORG, kind: "session_recap", sessionId: wSession, title: "Recap", summary: "done",
        body: `Thanks ${W_NAME}`, source: "openai", status: "ready", generatedAt: 5,
        emailDraft: { to: W_EMAIL, subject: "Your recap", body: `Call ${W_PHONE}` },
      });
      const runId = await ctx.db.insert("agentRuns", {
        orgId: ORG, initiatedBy: "user", runType: "chat", status: "completed", prompt: `Email ${W_EMAIL}`, summary: `Phone ${W_PHONE}`,
      });
      await ctx.db.insert("agentMessages", { orgId: ORG, runId, role: "assistant", body: `Zelda's email is ${W_EMAIL}` });
      return { walkIn, real, wSession, wSong, wArtifact, runId };
    });
    walkIn = ids.walkIn;
    real = ids.real;
    wSession = ids.wSession;
    wSong = ids.wSong;
    wArtifact = ids.wArtifact;
    run = ids.runId;
  });
  let run: Id<"agentRuns">;

  const owner = () => t.withIdentity({ subject: "u1", name: "Owner", orgId: ORG });
  const intern = () => t.withIdentity({ subject: "u2", name: "Intern", orgId: ORG });
  const frontDesk = () => t.withIdentity({ subject: "u3", name: "Front desk", orgId: ORG });
  const blob = (v: unknown) => JSON.stringify(v) ?? "";
  const noWalkInContacts = (v: unknown) => {
    const s = blob(v);
    expect(s).not.toContain(W_EMAIL);
    expect(s).not.toContain(W_PHONE);
    expect(s).not.toContain("5550142");
  };

  it("Messages: conversations, contact card and thread", async () => {
    const convos = await intern().query(api.messageInbox.conversations, {});
    noWalkInContacts(convos);
    expect(convos.find((c) => c.artistId === walkIn)?.name).toBe(W_NAME);
    expect(blob(convos)).toContain(R_PHONE); // a real client's phone is untouched

    const contact = await intern().query(api.messageInbox.contact, { artistId: walkIn });
    noWalkInContacts(contact);
    expect(contact?.name).toBe(W_NAME);
    const thread = await intern().query(api.messageInbox.thread, { artistId: walkIn });
    noWalkInContacts(thread);
    expect(thread).toHaveLength(1);

    // Searching the phone number does not reveal the walk-in by matching it.
    const byPhone = await intern().query(api.messageInbox.conversations, { search: W_PHONE });
    expect(byPhone.find((c) => c.artistId === walkIn)).toBeUndefined();

    for (const as of [owner, frontDesk]) {
      const c = await as().query(api.messageInbox.conversations, {});
      expect(c.find((x) => x.artistId === walkIn)?.phone).toBe(W_PHONE);
      const card = await as().query(api.messageInbox.contact, { artistId: walkIn });
      expect(card?.email).toBe(W_EMAIL);
      expect(card?.phone).toBe(W_PHONE);
      expect(blob(await as().query(api.messageInbox.thread, { artistId: walkIn }))).toContain(W_PHONE);
    }
    const realCard = await intern().query(api.messageInbox.contact, { artistId: real });
    expect(realCard?.email).toBe(R_EMAIL);
  });

  it("clientEmail.thread scrubs the walk-in's email and phone for the intern only", async () => {
    noWalkInContacts(await intern().query(api.clientEmail.thread, { artistId: walkIn }));
    for (const as of [owner, frontDesk]) {
      expect(blob(await as().query(api.clientEmail.thread, { artistId: walkIn }))).toContain(W_PHONE);
    }
    expect(blob(await intern().query(api.clientEmail.thread, { artistId: real }))).toContain(R_PHONE);
  });

  it("dataRights.exportArtist returns null for a walk-in to the intern, full export otherwise", async () => {
    expect(await intern().query(api.dataRights.exportArtist, { artistId: walkIn })).toBeNull();
    for (const as of [owner, frontDesk]) {
      const ex = await as().query(api.dataRights.exportArtist, { artistId: walkIn });
      expect(ex?.subject.email).toBe(W_EMAIL);
      expect(ex?.subject.phone).toBe(W_PHONE);
    }
    expect((await intern().query(api.dataRights.exportArtist, { artistId: real }))?.subject.email).toBe(R_EMAIL);
  });

  it("songs.get keeps the walk-in's name and drops email, phone and booked contact", async () => {
    const song = (await intern().query(api.songs.get, { id: wSong })) as { artist: Record<string, unknown> | null } | null;
    noWalkInContacts(song);
    expect(song?.artist?.name).toBe(W_NAME);
    for (const as of [owner, frontDesk]) {
      const s = (await as().query(api.songs.get, { id: wSong })) as { artist: Record<string, unknown> | null } | null;
      expect(s?.artist?.email).toBe(W_EMAIL);
      expect(s?.artist?.phone).toBe(W_PHONE);
      expect(blob((s as unknown as { sessions: unknown[] } | null)?.sessions ?? [])).toContain("bookedContact");
    }
  });

  it("sessions reads drop a walk-in's booked contact for the intern, keep the name", async () => {
    const got = await intern().query(api.sessions.get, { id: wSession });
    noWalkInContacts(got);
    expect((got as { artistName?: string } | null)?.artistName).toBe(W_NAME);
    noWalkInContacts(await intern().query(api.sessions.list, {}));
    noWalkInContacts(await intern().query(api.sessions.upcoming, {}));
    noWalkInContacts(await intern().query(api.sessions.inRange, { from: 0, to: Date.now() + 10 * 86_400_000 }));
    noWalkInContacts(await intern().query(api.shifts.mine, {}));
    for (const as of [owner, frontDesk]) {
      expect(blob(await as().query(api.sessions.get, { id: wSession }))).toContain(W_EMAIL);
    }
  });

  it("booking.booking hides a walk-in's email from a signed-in intern", async () => {
    const b = await intern().query(api.booking.booking, { sessionId: wSession });
    noWalkInContacts(b);
    for (const as of [owner, frontDesk]) {
      expect((await as().query(api.booking.booking, { sessionId: wSession }) as { clientEmail?: string | null })?.clientEmail).toBe(W_EMAIL);
    }
  });

  it("notification logs blank a walk-in's recipient for the intern", async () => {
    const recent = await intern().query(api.notifications.recent, {});
    noWalkInContacts(recent);
    expect(blob(recent)).toContain(R_PHONE);
    noWalkInContacts(await intern().query(api.notifications.forSession, { sessionId: wSession }));
    for (const as of [owner, frontDesk]) {
      expect(blob(await as().query(api.notifications.recent, {}))).toContain(W_EMAIL);
    }
  });

  it("waitlist keeps the walk-in's name and drops the email for the intern", async () => {
    const rows = (await intern().query(api.waitlist.list, {})) as { artistName: string; artistEmail: string | null }[];
    noWalkInContacts(rows);
    expect(rows[0]?.artistName).toBe(W_NAME);
    const ownerRows = (await owner().query(api.waitlist.list, {})) as { artistEmail: string | null }[];
    expect(ownerRows[0]?.artistEmail).toBe(W_EMAIL);
  });

  it("ops action emails and AI drafts drop a walk-in's address for the intern", async () => {
    noWalkInContacts(await intern().query(api.opsActions.list, {}));
    expect(blob(await owner().query(api.opsActions.list, {}))).toContain(W_EMAIL);
    noWalkInContacts(await intern().query(api.aiArtifacts.list, {}));
    noWalkInContacts(await intern().query(api.aiArtifacts.get, { id: wArtifact }));
    noWalkInContacts(await intern().query(api.aiArtifacts.forSession, { sessionId: wSession }));
    noWalkInContacts(await intern().query(api.agent.mergedDraftEmail, { artifactId: wArtifact }));
    expect(blob(await owner().query(api.aiArtifacts.get, { id: wArtifact }))).toContain(W_EMAIL);
    expect(blob(await frontDesk().query(api.agent.mergedDraftEmail, { artifactId: wArtifact }))).toContain(W_EMAIL);
  });

  it("assistant runs and messages are scrubbed for the intern", async () => {
    noWalkInContacts(await intern().query(api.agent.listRuns, {}));
    noWalkInContacts(await intern().query(api.agent.getRun, { id: run }));
    expect(blob(await owner().query(api.agent.getRun, { id: run }))).toContain(W_EMAIL);
  });

  it("device mirror drops a walk-in's booked contact and scrubs message bodies for the intern", async () => {
    noWalkInContacts(await intern().query(api.sync.snapshot, { table: "sessions" }));
    noWalkInContacts(await intern().query(api.sync.snapshot, { table: "clientMessages" }));
    noWalkInContacts(await intern().query(api.sync.pullChanges, { tables: ["sessions", "clientMessages"] }));
    expect(blob(await owner().query(api.sync.snapshot, { table: "sessions" }))).toContain(W_EMAIL);
    expect(blob(await frontDesk().query(api.sync.snapshot, { table: "clientMessages" }))).toContain(W_PHONE);
  });
});
