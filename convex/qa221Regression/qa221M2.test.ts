/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- QA regression scripts kept as QA wrote them. */
// QA ONLY (PR #221 re-check 7dc1d7f) - NOT COMMITTED.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump, ROLES } from "./qa221Fixture";

const ROLES_ALL = ["owner", "artist_relations", "intern"] as const;

it("M2 surfaces", async () => {
  const f = await setup();
  const { t, ids } = f;
  const out: any = {};
  const call = async (o: any, k: string, p: Promise<any>) => { try { o[k] = await p; } catch (e) { o[k] = { ERROR: String(e).slice(0, 200) }; } };
  for (const role of ROLES_ALL) {
    const u = as(t, role); const o: any = {};
    await call(o, "messageInbox.conversations", u.query(api.messageInbox.conversations, {} as never));
    for (const term of ["555-0142", "5550142", "555-0177", "zelda.quill", "Zelda", "0142"]) {
      await call(o, `messageInbox.conversations?search=${term}`, u.query(api.messageInbox.conversations, { search: term } as never));
    }
    await call(o, "messageInbox.contact.w1", u.query(api.messageInbox.contact, { artistId: ids.w1 } as never));
    await call(o, "messageInbox.contact.w2", u.query(api.messageInbox.contact, { artistId: ids.w2 } as never));
    await call(o, "messageInbox.thread.w1", u.query(api.messageInbox.thread, { artistId: ids.w1 } as never));
    await call(o, "messageInbox.thread.w2", u.query(api.messageInbox.thread, { artistId: ids.w2 } as never));
    await call(o, "clientEmail.thread.w1", u.query(api.clientEmail.thread, { artistId: ids.w1 } as never));
    await call(o, "clientEmail.thread.w2", u.query(api.clientEmail.thread, { artistId: ids.w2 } as never));
    await call(o, "dataRights.exportArtist.w1", u.query(api.dataRights.exportArtist, { artistId: ids.w1 } as never));
    await call(o, "dataRights.exportArtist.w2", u.query(api.dataRights.exportArtist, { artistId: ids.w2 } as never));
    await call(o, "dataRights.exportArtist.r1", u.query(api.dataRights.exportArtist, { artistId: ids.r1 } as never));
    await call(o, "songs.get.w2", u.query(api.songs.get, { id: f.songId } as never));
    await call(o, "sessions.list", u.query(api.sessions.list, {} as never));
    await call(o, "sessions.inRange", u.query(api.sessions.inRange, { from: f.start - 86_400_000 * 3, to: f.start + 86_400_000 * 3 } as never));
    await call(o, "sessions.upcoming", u.query(api.sessions.upcoming, {} as never));
    await call(o, "sessions.get", u.query(api.sessions.get, { id: f.sessionId } as never));
    await call(o, "shifts.mine", u.query(api.shifts.mine, {} as never));
    await call(o, "booking.booking", u.query(api.booking.booking, { sessionId: f.sessionId } as never));
    await call(o, "notifications.recent", u.query(api.notifications.recent, {} as never));
    await call(o, "notifications.forSession", u.query(api.notifications.forSession, { sessionId: f.sessionId } as never));
    await call(o, "waitlist.list", u.query(api.waitlist.list, {} as never));
    await call(o, "opsActions.list", u.query(api.opsActions.list, {} as never));
    await call(o, "aiArtifacts.list", u.query(api.aiArtifacts.list, {} as never));
    await call(o, "aiArtifacts.forSession", u.query(api.aiArtifacts.forSession, { sessionId: f.sessionId } as never));
    await call(o, "aiArtifacts.get", u.query(api.aiArtifacts.get, { id: f.artifactId } as never));
    await call(o, "agent.mergedDraftEmail", u.query(api.agent.mergedDraftEmail, { artifactId: f.artifactId } as never));
    await call(o, "agent.listRuns", u.query(api.agent.listRuns, {} as never));
    const runs: any = o["agent.listRuns"];
    if (Array.isArray(runs) && runs[0]) await call(o, "agent.getRun", u.query(api.agent.getRun, { id: runs[0]._id } as never));
    await call(o, "agent.listApprovals", u.query(api.agent.listApprovals, {} as never));
    await call(o, "agent.listInsights", u.query(api.agent.listInsights, {} as never));
    await call(o, "messageInbox.contact.r1", u.query(api.messageInbox.contact, { artistId: ids.r1 } as never));
    out[role] = o;
  }
  // public checkout: no identity at all
  const pub: any = {};
  await call(pub, "booking.booking.anonymous", t.query(api.booking.booking, { sessionId: f.sessionId } as never));
  out.anonymous = pub;
  await dump("m2-98e0", out);
  expect(1).toBe(1);
});
