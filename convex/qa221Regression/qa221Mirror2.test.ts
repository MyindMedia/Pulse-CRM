/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY (PR #221 re-check 7dc1d7f) - NOT COMMITTED.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { mirrorSightTag } from "../lib/mirroredTables";
import { STUDIO_ROLE_CAPABILITIES } from "../lib/accessPolicies";
import { setup, as, dump } from "./qa221Fixture";

const CONTACT = /(zelda\.quill|yara\.walk|walkin-qa|\(?555\)?[ .-]?01[ .-]?[47][27])/i;
function hits(v: unknown): string[] {
  const out: string[] = [];
  const walk = (x: any, p: string) => {
    if (typeof x === "string") { if (CONTACT.test(x)) out.push(`${p}="${x.slice(0, 100)}"`); }
    else if (Array.isArray(x)) x.forEach((y, i) => walk(y, `${p}[${i}]`));
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) walk(y, `${p}.${k}`);
  };
  walk(v, "");
  return out;
}

it("mirror", async () => {
  const f = await setup();
  const out: any = {};
  for (const role of ["owner", "artist_relations", "intern"]) {
    const u = as(f.t, role);
    const caps = new Set<string>(STUDIO_ROLE_CAPABILITIES[role as never] as string[]);
    const tables: string[] = (await u.query(api.sync.mirroredTables, {} as never)) as never;
    const r: any = { tables: tables.length, snap: {}, snapHits: {} };
    for (const tb of tables) {
      let cursor: string | null = null; let docs: any[] = [];
      for (let i = 0; i < 30; i++) {
        const res: any = await u.query(api.sync.snapshot, { table: tb, cursor, limit: 100 } as never);
        docs = docs.concat(res.docs); if (res.isDone) break; cursor = res.cursor;
      }
      const h = hits(docs);
      if (h.length) r.snapHits[tb] = h;
      if (tb === "sessions") r.sessions = docs.map((d) => ({ title: d.title, bookedContact: d.bookedContact ?? null, notes: d.notes ?? null }));
      if (tb === "clientMessages") r.clientMessages = docs.map((d) => ({ body: d.body, subject: d.subject }));
      if (tb === "artists") r.artistNames = docs.map((d) => d.name).sort();
    }
    const pull: any = await u.query(api.sync.pullChanges, { cursor: null, limit: 500 } as never);
    r.pullHits = {};
    for (const c of pull.changes) { const h = hits(c.doc); if (h.length) (r.pullHits[c.table] ??= []).push(...h); }
    const tag = mirrorSightTag({ capabilities: caps } as never);
    r.tag = tag;
    const now = Date.now();
    for (const old of ["m2", "m3"]) {
      r[`cursor_${old}`] = await u.query(api.sync.cursorIsUsable, { cursor: `${now}:${now}:${tag.replace(/^m4\./, old + ".")}` } as never);
    }
    r.cursor_m4 = await u.query(api.sync.cursorIsUsable, { cursor: `${now}:${now}:${tag}` } as never);
    out[role] = r;
  }
  await dump("mirror-98e0", out);
  expect(1).toBe(1);
});
