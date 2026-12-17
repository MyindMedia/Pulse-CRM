/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY - NOT COMMITTED.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump } from "./qa221Fixture";
const CONTACT = /(zelda\.quill|yara\.walk|walkin-qa|\(?555\)?[ .-]?01[ .-]?[47][27])/i;
it("exports", async () => {
  const f = await setup();
  const out: any = {};
  for (const role of ["owner", "artist_relations", "intern"]) {
    const u = as(f.t, role); const o: any = {};
    for (const name of ["clientsCsv", "bookingsCsv", "songsCsv", "activityCsv"] as const) {
      try { const r: any = await u.mutation((api.exports as any)[name], {}); o[name] = { leak: CONTACT.test(r.csv), lines: r.csv.split("\n").filter((l: string) => CONTACT.test(l)).slice(0, 3) }; }
      catch (e) { o[name] = { err: String(e).slice(0, 90) }; }
    }
    out[role] = o;
  }
  await dump("exports-98e0", out);
  expect(1).toBe(1);
});
