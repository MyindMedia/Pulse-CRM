/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY (PR #221 re-check 98e02673) - NOT COMMITTED.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump } from "./qa221Fixture";

it("free text surfaces", async () => {
  const f = await setup();
  const { t, ids } = f;
  const out: any = {};
  const call = async (o: any, k: string, p: Promise<any>) => { try { o[k] = await p; } catch (e) { o[k] = { ERROR: String(e).slice(0, 160) }; } };
  for (const role of ["owner", "artist_relations", "intern"]) {
    const u = as(t, role); const o: any = {};
    const range = { from: f.start - 86_400_000 * 3, to: f.start + 86_400_000 * 5 };
    await call(o, "sessions.list", u.query(api.sessions.list, {} as never));
    await call(o, "sessions.inRange", u.query(api.sessions.inRange, range as never));
    await call(o, "sessions.upcoming", u.query(api.sessions.upcoming, {} as never));
    await call(o, "sessions.get", u.query(api.sessions.get, { id: f.sessionId } as never));
    await call(o, "sessions.get.formats", u.query(api.sessions.get, { id: f.fmtSession } as never));
    await call(o, "sessions.get.rita", u.query(api.sessions.get, { id: f.ritaSession } as never));
    await call(o, "sessions.myEngineerRequests", u.query(api.sessions.myEngineerRequests, {} as never));
    await call(o, "shifts.mine", u.query(api.shifts.mine, {} as never));
    await call(o, "arrivalPrep.brief", u.query(api.arrivalPrep.brief, { sessionId: f.sessionId } as never));
    await call(o, "sessionNotes.list", u.query(api.sessionNotes.list, { sessionId: f.sessionId } as never));
    await call(o, "sessionNotes.list.rita", u.query(api.sessionNotes.list, { sessionId: f.ritaSession } as never));
    await call(o, "engineeringLogs.forSession", u.query(api.engineeringLogs.forSession, { sessionId: f.sessionId } as never));
    await call(o, "booking.booking", u.query(api.booking.booking, { sessionId: f.sessionId } as never));
    await call(o, "booking.booking.formats", u.query(api.booking.booking, { sessionId: f.fmtSession } as never));
    await call(o, "today.today", u.query(api.today.today, {} as never));
    await call(o, "predictions.sessionRisk", u.query(api.predictions.sessionRisk, { sessionId: f.sessionId } as never));
    await call(o, "predictions.upcomingRisks", u.query(api.predictions.upcomingRisks, {} as never));
    await call(o, "mediaLibrary.linkChoices", u.query(api.mediaLibrary.linkChoices, {} as never));
    await call(o, "songs.get", u.query(api.songs.get, { id: f.songId } as never));
    await call(o, "songs.list", u.query(api.songs.list, {} as never));
    await call(o, "songs.picker", u.query(api.songs.picker, {} as never));
    await call(o, "songs.overview", u.query(api.songs.overview, { songId: f.songId } as never));
    await call(o, "projects.board", u.query(api.projects.board, {} as never));
    await call(o, "projects.get", u.query(api.projects.get, { id: f.projectId } as never));
    await call(o, "projects.todayCards", u.query(api.projects.todayCards, {} as never));
    await call(o, "waitlist.list", u.query(api.waitlist.list, {} as never));
    await call(o, "invoices.get", u.query(api.invoices.get, { id: f.invoiceId } as never));
    await call(o, "sessionDetail.extras", u.query(api.sessionDetail.extras, { sessionId: f.sessionId } as never));
    await call(o, "messageInbox.conversations", u.query(api.messageInbox.conversations, {} as never));
    await call(o, "notifications.recent", u.query(api.notifications.recent, {} as never));
    await call(o, "dataRights.exportArtist.w2", u.query(api.dataRights.exportArtist, { artistId: ids.w2 } as never));
    out[role] = o;
  }
  const pub: any = {};
  await call(pub, "booking.booking", t.query(api.booking.booking, { sessionId: f.sessionId } as never));
  await call(pub, "booking.booking.formats", t.query(api.booking.booking, { sessionId: f.fmtSession } as never));
  out.anonymous = pub;
  await dump("free-98e0", out);
  expect(1).toBe(1);
});
