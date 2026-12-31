// QA #221 re-check of 98e02673: org-wide walk-in contact scrubbing at the
// boundary of every public function, the remaining free-text paths, phone
// and email format gaps, and stale mirror cursors.
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import { setup, as, W2 } from "./qa221Regression/qa221Fixture";
import { scrubWalkInText } from "./lib/visitorContacts";

// Contact tokens, not followed by another digit (so the partial "555-01770" is not a hit).
const CONTACT = /(zelda\.quill|yara\.walk|walkin-qa\.test|walkin-qa%40|yara-walk-walkin|(?<!\d)\(?555\)?[ ./\-]?01[ .\-]?[47][27](?!\d)|5550177(?!\d)|5550142(?!\d)|15550177(?!\d))/i;
type Pull = { cursor: string; reset?: boolean; changes: { table: string }[] };
const pullOf = (v: unknown) => v as Pull;

function hits(v: unknown): string[] {
  const out: string[] = [];
  const walk = (x: unknown, p: string) => {
    if (typeof x === "string") { if (CONTACT.test(x)) out.push(`${p}="${x.slice(0, 100)}"`); }
    else if (Array.isArray(x)) x.forEach((y: unknown, i) => walk(y, `${p}[${i}]`));
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) walk(y, `${p}.${k}`);
  };
  walk(v, "");
  return out;
}
const TXT = "reach Yara at (555) 0177 or yara.walk@walkin-qa.test";

describe("walk-in contacts: org-wide boundary scrub", () => {
  it("matcher covers the format gaps QA listed (L-m)", () => {
    const y = { email: W2.email, phone: W2.phone };
    for (const form of [
      "https://x.test/?e=yara.walk%40walkin-qa.test", "15550177", "+15550177", "+1 555 0177", "1-555-0177",
      "+1 (555) 0177", "1 555 0177", "555/0177", "(555) 0177",
    ]) {
      expect(scrubWalkInText(`before ${form} after`, y), form).not.toMatch(CONTACT);
    }
    expect(scrubWalkInText("call +1 555 0177", y)).toBe("call [hidden]");
    expect(scrubWalkInText("F1 (555) 0177", y)).toBe("F1 [hidden]");
    const ten = { email: "zelda.quill@walkin-qa.test", phone: "415-555-0142" };
    for (const form of ["555-0142", "(555) 0142", "555 0142", "5550142", "555.0142", "555/0142"]) {
      expect(scrubWalkInText(`local ${form}`, ten), form).toBe("local [hidden]");
    }
    // Slug form of the email.
    expect(scrubWalkInText("yara-walk-walkin-qa-test", y)).toBe("[hidden]");
  });

  it("matcher keeps QA's no-over-scrub cases intact", () => {
    const ten = { email: "rita.real@client-qa.test", phone: "415-555-0142" };
    for (const t of [
      "Rita paid INV-0042, $1,555.00 at 10:30.", "Mix at 5:55 PM, deposit $150.", "Room 555 booked 0177 times? no",
      "Track 555 - take 0177", "Session 10:00-12:00, invoice INV-5550", "BPM 128, key Am", "paid 415.55 on 01/42?",
      "ref 4155550143", "415-555-01420", "94155550142", "Room 555 / 0177",
    ]) expect(scrubWalkInText(t, ten), t).toBe(t);
    const y = { email: W2.email, phone: W2.phone };
    for (const t of ["Intern shift 5:55 to 7:00, INV-0042", "lunch $5.55", "555-0178", "555-01770", "9555-0177"]) {
      expect(scrubWalkInText(t, y), t).toBe(t);
    }
  });

  it("a real client's records that quote a walk-in are scrubbed for the intern (L-k)", async () => {
    const f = await setup();
    const intern = as(f.t, "intern");
    const range = { from: f.start - 86_400_000 * 3, to: f.start + 86_400_000 * 5 };
    for (const r of [
      await intern.query(api.sessions.list, {}),
      await intern.query(api.sessions.inRange, range),
      await intern.query(api.sessions.upcoming, {}),
      await intern.query(api.sessions.get, { id: f.ritaSession }),
      await intern.query(api.dataRights.exportArtist, { artistId: f.ids.r1 }),
      await intern.query(api.sync.snapshot, { table: "sessions" }),
    ]) expect(hits(r)).toEqual([]);
    const rita = await intern.query(api.sessions.get, { id: f.ritaSession });
    expect(rita?.notes).toBe("Rita paid INV-0042, $1,555.00 at 10:30. Studio line 555-0199. Also knows Yara [hidden].");
    // Owner and front desk still see it raw.
    for (const role of ["owner", "artist_relations"]) {
      const raw = await as(f.t, role).query(api.sessions.get, { id: f.ritaSession });
      expect(raw?.notes).toContain("(555) 0177");
    }
  });

  it("remaining free-text paths QA listed (L-d to L-j, Low rights export)", async () => {
    const f = await setup();
    const intern = as(f.t, "intern");
    const calls: Record<string, Promise<unknown>> = {
      "exports.songsCsv": intern.mutation(api.exports.songsCsv, {}),
      "messageInbox.contact": intern.query(api.messageInbox.contact, { artistId: f.ids.w2 }),
      "projects.linkCandidates": intern.query(api.projects.linkCandidates, {} as never),
      "reviews.forSession": intern.query(api.reviews.forSession, { sessionId: f.sessionId }),
      "sessionFiles.songChoices": intern.query(api.sessionFiles.songChoices, { sessionId: f.sessionId } as never),
      "waitlist.list": intern.query(api.waitlist.list, {}),
      "rightsExport.packet": intern.query(api.rightsExport.packet, { songId: f.songId } as never),
      "sync.snapshot songs": intern.query(api.sync.snapshot, { table: "songs" }),
      "sync.snapshot projects": intern.query(api.sync.snapshot, { table: "projects" }),
      "sync.snapshot projectTasks": intern.query(api.sync.snapshot, { table: "projectTasks" }),
      "sync.pullChanges": intern.query(api.sync.pullChanges, { cursor: null, limit: 500 }),
    };
    const failed: Record<string, unknown> = {};
    for (const [k, p] of Object.entries(calls)) {
      try {
        const r = await p;
        const h = hits(r);
        if (h.length) failed[k] = h;
        if (r && typeof r === "object" && "ERROR" in (r as object)) failed[k] = r;
      } catch (e) { failed[k] = String(e).slice(0, 120); }
    }
    expect(failed).toEqual({});
    // Owner still sees raw text on these paths.
    const owner = as(f.t, "owner");
    expect(hits(await owner.query(api.waitlist.list, {}))).not.toEqual([]);
    expect(hits(await owner.query(api.sync.snapshot, { table: "songs" }))).not.toEqual([]);
    expect(hits(await owner.mutation(api.exports.songsCsv, {}))).not.toEqual([]);
  });

  it("pullChanges after real mutations scrubs songs, projects and projectTasks", async () => {
    const f = await setup();
    const intern = as(f.t, "intern");
    const owner = as(f.t, "owner");
    const before: unknown = await intern.query(api.sync.pullChanges, { cursor: null, limit: 500 });
    const taskId = await f.t.run(async (ctx) => (await ctx.db.query("projectTasks").first())!._id);
    await owner.mutation(api.sessions.create, { title: "New Yara session " + TXT, artistId: f.ids.w2, serviceType: "mixing", roomId: f.roomId, startTime: f.start + 4 * 86_400_000, endTime: f.start + 4 * 86_400_000 + 3600_000 } as never);
    await owner.mutation(api.projects.updateTask, { id: taskId, title: "Updated task " + TXT } as never);
    await owner.mutation(api.songs.update, { id: f.songId, brief: "Updated brief again " + TXT } as never);
    await owner.mutation(api.projects.update, { id: f.projectId, notes: "Updated project " + TXT } as never);
    const pull: unknown = await intern.query(api.sync.pullChanges, { cursor: pullOf(before).cursor, limit: 500 });
    const tables = new Set(pullOf(pull).changes.map((c) => c.table));
    expect(tables.has("songs")).toBe(true);
    expect(tables.has("projectTasks")).toBe(true);
    expect(hits(pull)).toEqual([]);
    const ownerPull: unknown = await owner.query(api.sync.pullChanges, { cursor: null, limit: 500 });
    expect(hits(ownerPull)).not.toEqual([]);
  });

  it("pullChanges refuses stale epoch cursors like cursorIsUsable", async () => {
    const f = await setup();
    for (const role of ["owner", "artist_relations", "intern"]) {
      const u = as(f.t, role);
      const p: unknown = await u.query(api.sync.pullChanges, { cursor: null, limit: 500 });
      const cur: string = pullOf(p).cursor;
      const [ts, at] = cur.split(":");
      const tag = cur.split(":").slice(2).join(":");
      expect(tag.startsWith("m6.")).toBe(true);
      for (const old of ["m2", "m3", "m4", "m5"]) {
        const stale = `${ts}:${at}:${tag.replace(/^m6\./, old + ".")}`;
        const usable: unknown = await u.query(api.sync.cursorIsUsable, { cursor: stale });
        expect((usable as { usable: boolean }).usable, `${role} ${old}`).toBe(false);
        const r: unknown = await u.query(api.sync.pullChanges, { cursor: stale, limit: 500 });
        expect(pullOf(r).reset, `${role} ${old}`).toBe(true);
        expect(pullOf(r).changes).toEqual([]);
      }
      const ok: unknown = await u.query(api.sync.pullChanges, { cursor: cur, limit: 500 });
      expect(pullOf(ok).reset).toBeUndefined();
    }
  });

  it("public pages without a studio identity are unchanged; invoicePay stays public", async () => {
    const f = await setup();
    const b: unknown = await f.t.query(api.booking.booking, { sessionId: f.sessionId });
    expect(JSON.stringify(b)).toContain(W2.email);
    const pay: unknown = await f.t.query(api.invoicePay.get, { invoiceId: f.invoiceId });
    expect(hits(pay)).not.toEqual([]);
  });
});
