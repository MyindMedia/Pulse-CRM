/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY - NOT COMMITTED.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump } from "./qa221Fixture";
const CONTACT = /(zelda\.quill|yara\.walk|walkin-qa|\(?555\)?[ .-]?01[ .-]?[47][27])/i;
it("notes", async () => {
  const f = await setup();
  await f.owner.mutation(api.sessionNotes.add, { sessionId: f.sessionId, body: "Yara's cell is 555-0177, email yara.walk@walkin-qa.test" } as never);
  const out: any = {};
  for (const role of ["owner", "intern"]) {
    const u = as(f.t, role); const o: any = {};
    for (const [k, p] of [
      ["sessionNotes.list", u.query(api.sessionNotes.list, { sessionId: f.sessionId } as never)],
      ["engineeringLogs.forSession", u.query(api.engineeringLogs.forSession, { sessionId: f.sessionId } as never)],
      ["arrivalPrep.brief", u.query(api.arrivalPrep.brief, { sessionId: f.sessionId } as never)],
    ] as const) {
      try { const r = await p; const s = JSON.stringify(r); o[k] = { leak: CONTACT.test(s ?? ""), sample: s?.slice(0, 300) }; } catch (e) { o[k] = { err: String(e).slice(0, 100) }; }
    }
    // mirror sessionNotes?
    try {
      const tables: any = await u.query(api.sync.mirroredTables, {} as never);
      o.mirrorTables = tables.filter((t: string) => /note|session|message/i.test(t));
      if (tables.includes("sessionNotes")) {
        const snap: any = await u.query(api.sync.snapshot, { table: "sessionNotes", limit: 100 } as never);
        o.mirrorSessionNotes = { leak: CONTACT.test(JSON.stringify(snap.docs)), sample: JSON.stringify(snap.docs).slice(0, 300) };
      }
    } catch (e) { o.mirror = String(e).slice(0, 100); }
    out[role] = o;
  }
  await dump("notes-98e0", out);
  expect(1).toBe(1);
});
