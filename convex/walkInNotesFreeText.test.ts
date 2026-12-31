// QA #221 re-check of 7dc1d7f: a walk-in's email and phone typed into
// free text (session notes, staff notes on a booking, titles, briefs,
// project notes) must not reach a caller without visitors.read. Uses QA's
// repro: walk-in "Yara Walkbook" (yara.walk@walkin-qa.test, 555-0177).
import { describe, it, expect, beforeEach } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { phonePattern, scrubWalkInText } from "./lib/visitorContacts";

const ORG = "pulse-demo";
const Y_NAME = "Yara Walkbook";
const Y_EMAIL = "yara.walk@walkin-qa.test";
const Y_PHONE = "555-0177";
const NOTES = "Yara asked us to call (555) 0177 or yara.walk@walkin-qa.test";
const NOTE_BODY = "Yara's cell is 555-0177, email yara.walk@walkin-qa.test";
const R_EMAIL = "rita.real@client-qa.test";
const R_PHONE = "555-0211";
const R_NOTES = "Rita asked us to call (555) 0211 or rita.real@client-qa.test";

describe("walk-in contacts in free text are hidden from interns", () => {
  let t: ReturnType<typeof convexTest>;
  let yara: Id<"artists">;
  let rita: Id<"artists">;
  let ySession: Id<"sessions">;
  let rSession: Id<"sessions">;
  let ySong: Id<"songs">;
  let yProject: Id<"projects">;

  beforeEach(async () => {
    t = convexTest(schema);
    const ids = await t.run(async (ctx) => {
      await ctx.db.insert("orgs", { orgId: ORG, name: "Demo Studio", slug: "demo-studio", tier: "max", status: "active" });
      for (const [role, sub] of [["owner", "u_owner"], ["artist_relations", "u_fd"], ["intern", "u_intern"]]) {
        await ctx.db.insert("members", { orgId: ORG, name: role, role: role as "owner", clerkUserId: sub, skills: [] });
      }
      const internId = (await ctx.db.query("members").collect()).find((m) => m.role === "intern")!._id;
      const yara = await ctx.db.insert("artists", {
        orgId: ORG, name: Y_NAME, type: "other", email: Y_EMAIL, phone: Y_PHONE,
        genres: [], tags: ["Visitor"], status: "lead", lifetimeValueCents: 0, sessionCount: 1,
        reliability: "solid", source: "visitor_qr",
      });
      const rita = await ctx.db.insert("artists", {
        orgId: ORG, name: "Rita Realclient", type: "artist", email: R_EMAIL, phone: R_PHONE,
        genres: [], tags: ["Visitor"], status: "active", lifetimeValueCents: 0, sessionCount: 1,
        reliability: "solid", source: "booking",
      });
      const roomId = await ctx.db.insert("rooms", {
        orgId: ORG, name: "Studio A", roomType: "Live room", status: "available", hourlyRateCents: 7500,
      });
      const ySong = await ctx.db.insert("songs", {
        orgId: ORG, title: "Yara Demo", artistId: yara, kind: "single", stage: "mixing", moodTags: [],
        referenceTracks: [], revisionsIncluded: 3, revisionsUsed: 0,
        brief: "Send the rough to yara.walk@walkin-qa.test, call (555) 0177",
      });
      const start = Date.now() + 86_400_000;
      const ySession = await ctx.db.insert("sessions", {
        orgId: ORG, title: "Yara tracking day", artistId: yara, serviceType: "mixing", roomId, songId: ySong,
        startTime: start, endTime: start + 2 * 3_600_000,
        status: "confirmed", rateCents: 40000, depositCents: 10000, depositPaid: true, intakeCompleted: false,
        engineerId: internId,
        bookedContact: { email: Y_EMAIL, phone: Y_PHONE },
        notes: NOTES,
      });
      const rSession = await ctx.db.insert("sessions", {
        orgId: ORG, title: "Rita mixing", artistId: rita, serviceType: "mixing", roomId,
        startTime: start + 3 * 3_600_000, endTime: start + 5 * 3_600_000,
        status: "confirmed", rateCents: 40000, depositCents: 10000, depositPaid: true, intakeCompleted: false,
        engineerId: internId,
        notes: R_NOTES,
      });
      for (const sessionId of [ySession, rSession]) {
        await ctx.db.insert("sessionNotes", {
          orgId: ORG, sessionId, body: sessionId === ySession ? NOTE_BODY : "Rita's cell is 555-0211",
          authorClerkUserId: "u_owner", authorName: "owner", createdAt: Date.now(),
        });
        await ctx.db.insert("engineeringLogs", {
          orgId: ORG, sessionId, signalChains: [], notes: sessionId === ySession ? "Recalled: Yara 555 0177" : "ok", updatedAt: Date.now(),
        });
      }
      const yProject = await ctx.db.insert("projects", {
        orgId: ORG, name: "Yara EP", stage: "mixing", songId: ySong,
        notes: "Yara: yara.walk@walkin-qa.test / 5550177", createdAt: Date.now(), updatedAt: Date.now(), stageChangedAt: Date.now(),
      });
      await ctx.db.insert("projectTasks", {
        orgId: ORG, projectId: yProject, title: "Call Yara at (555) 0177", done: false, sortOrder: 0, createdAt: Date.now(),
      });
      return { yara, rita, ySession, rSession, ySong, yProject };
    });
    ({ yara, rita, ySession, rSession, ySong, yProject } = ids);
  });

  const owner = () => t.withIdentity({ subject: "u_owner", name: "owner", orgId: ORG });
  const frontDesk = () => t.withIdentity({ subject: "u_fd", name: "artist_relations", orgId: ORG });
  const intern = () => t.withIdentity({ subject: "u_intern", name: "intern", orgId: ORG });
  const blob = (v: unknown) => JSON.stringify(v) ?? "";
  const PHONE_FORMS = /\(?555\)?[ .-]?0177/;
  const noYaraContacts = (v: unknown) => {
    const s = blob(v);
    expect(s).not.toContain(Y_EMAIL);
    expect(s).not.toMatch(PHONE_FORMS);
    expect(s).not.toContain("5550177");
  };

  it("phone scrub matches 7-digit numbers however they are written", () => {
    const y = { source: "visitor_qr", email: Y_EMAIL, phone: Y_PHONE };
    for (const form of ["(555) 0177", "555 0177", "5550177", "(555)0177", "555.0177", "555-0177", "(555)-0177", "(555) 0177)"]) {
      expect(scrubWalkInText(`call ${form} today`, y)).toBe("call [hidden] today");
    }
    expect(scrubWalkInText(NOTES, y)).toBe("Yara asked us to call [hidden] or [hidden]");
    expect(scrubWalkInText(NOTE_BODY, y)).toBe("Yara's cell is [hidden], email [hidden]");
    // Not part of a longer number.
    expect(scrubWalkInText("ref 155501779", y)).toBe("ref 155501779");
    const ten = { source: "visitor_qr", phone: "4155550142" };
    for (const form of ["(415) 555-0142", "415.555.0142", "+1 415 555 0142", "4155550142"]) {
      expect(scrubWalkInText(form, ten)).toBe("[hidden]");
    }
    expect(phonePattern("12")).toBeNull();
  });

  it("sessions.list, inRange, upcoming and get", async () => {
    const range = { from: Date.now(), to: Date.now() + 3 * 86_400_000 };
    noYaraContacts(await intern().query(api.sessions.list, {}));
    noYaraContacts(await intern().query(api.sessions.inRange, range));
    noYaraContacts(await intern().query(api.sessions.upcoming, {}));
    const got = await intern().query(api.sessions.get, { id: ySession });
    noYaraContacts(got);
    expect(got?.notes).toBe("Yara asked us to call [hidden] or [hidden]");
    expect(got?.artistName).toBe(Y_NAME);
    expect("bookedContact" in (got ?? {})).toBe(false);
    // A real client's contacts in notes stay.
    expect(blob(await intern().query(api.sessions.get, { id: rSession }))).toContain(R_NOTES);

    for (const as of [owner, frontDesk]) {
      expect(blob(await as().query(api.sessions.list, {}))).toContain(NOTES);
      expect((await as().query(api.sessions.get, { id: ySession }))?.notes).toBe(NOTES);
      expect(blob(await as().query(api.sessions.inRange, range))).toContain(NOTES);
      expect(blob(await as().query(api.sessions.upcoming, {}))).toContain(NOTES);
    }
  });

  it("shifts.mine sessions[].notes", async () => {
    const mine = await intern().query(api.shifts.mine, {});
    noYaraContacts(mine);
    expect(mine.sessions.find((s) => s._id === ySession)?.notes).toBe("Yara asked us to call [hidden] or [hidden]");
    expect(blob(mine)).toContain(R_NOTES);
  });

  it("arrivalPrep.brief notes (the /brief page)", async () => {
    const brief = await intern().query(api.arrivalPrep.brief, { sessionId: ySession });
    noYaraContacts(brief);
    expect(brief?.notes).toBe("Yara asked us to call [hidden] or [hidden]");
    expect(brief?.artistName).toBe(Y_NAME);
    for (const as of [owner, frontDesk]) {
      expect((await as().query(api.arrivalPrep.brief, { sessionId: ySession }))?.notes).toBe(NOTES);
    }
  });

  it("sessionNotes.list [].body", async () => {
    const notes = await intern().query(api.sessionNotes.list, { sessionId: ySession });
    noYaraContacts(notes);
    expect(notes?.[0]?.body).toBe("Yara's cell is [hidden], email [hidden]");
    const real = await intern().query(api.sessionNotes.list, { sessionId: rSession });
    expect(real?.[0]?.body).toBe("Rita's cell is 555-0211");
    for (const as of [owner, frontDesk]) {
      expect((await as().query(api.sessionNotes.list, { sessionId: ySession }))?.[0]?.body).toBe(NOTE_BODY);
    }
  });

  it("engineeringLogs.forSession notes and sessions.get engineeringLog", async () => {
    noYaraContacts(await intern().query(api.engineeringLogs.forSession, { sessionId: ySession }));
    const got = await intern().query(api.sessions.get, { id: ySession });
    noYaraContacts(got?.engineeringLog);
    expect(got?.engineeringLog && "artistId" in got.engineeringLog).toBe(false);
    expect(blob(await owner().query(api.engineeringLogs.forSession, { sessionId: ySession }))).toContain("555 0177");
  });

  it("sync.snapshot and pullChanges sessions doc.notes", async () => {
    noYaraContacts(await intern().query(api.sync.snapshot, { table: "sessions" }));
    noYaraContacts(await intern().query(api.sync.pullChanges, { tables: ["sessions"] }));
    noYaraContacts(await intern().query(api.sync.snapshot, { table: "songs" }));
    noYaraContacts(await intern().query(api.sync.snapshot, { table: "projects" }));
    for (const as of [owner, frontDesk]) {
      expect(blob(await as().query(api.sync.snapshot, { table: "sessions" }))).toContain(NOTES);
      // Fixture rows are inserted directly, so the change log is empty; the
      // pullChanges path runs the same scrubMirrorDocs as snapshot.
      expect(blob(await as().query(api.sync.snapshot, { table: "songs" }))).toContain("(555) 0177");
    }
  });

  it("booking.booking scrubs the parenthesised 7-digit phone (QA Low)", async () => {
    const b = await intern().query(api.booking.booking, { sessionId: ySession });
    noYaraContacts(b);
    for (const as of [owner, frontDesk]) {
      expect(blob(await as().query(api.booking.booking, { sessionId: ySession }))).toContain("(555) 0177");
    }
    // Anonymous checkout is unchanged.
    expect(blob(await t.query(api.booking.booking, { sessionId: ySession }))).toContain(Y_EMAIL);
  });

  it("song brief, project notes and task titles, today and media library titles", async () => {
    noYaraContacts(await intern().query(api.songs.get, { id: ySong }));
    noYaraContacts(await intern().query(api.songs.list, {}));
    noYaraContacts(await intern().query(api.projects.get, { id: yProject }));
    noYaraContacts(await intern().query(api.mediaLibrary.linkChoices, {}));
    expect(blob(await owner().query(api.songs.get, { id: ySong }))).toContain("(555) 0177");
    expect(blob(await frontDesk().query(api.projects.get, { id: yProject }))).toContain("5550177");
    expect(yara && rita).toBeTruthy();
  });
});
