/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY (PR #221 re-check 98e02673) - NOT COMMITTED. Mirror snapshot/pull, and pullChanges with real mutations + epoch cursors.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump } from "./qa221Fixture";

const CONTACT = /(zelda\.quill|yara\.walk|walkin-qa|walkin-qa%40|\(?555\)?[ .-]?01[ .-]?[47][27]|5550177|5550142|15550177)/i;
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
async function snapAll(u: any) {
  const tables: string[] = await u.query(api.sync.mirroredTables, {} as never);
  const res: any = {};
  for (const tb of tables) {
    let cursor: string | null = null; let docs: any[] = [];
    for (let i = 0; i < 30; i++) {
      const r: any = await u.query(api.sync.snapshot, { table: tb, cursor, limit: 100 } as never);
      docs = docs.concat(r.docs); if (r.isDone) break; cursor = r.cursor;
    }
    res[tb] = docs;
  }
  return res;
}
function groupHits(pull: any) {
  const h: any = {};
  for (const c of pull.changes ?? []) { const x = hits({ doc: c.doc, ...(c.deleted ? { deleted: c } : {}) }); if (x.length) (h[c.table] ??= []).push(...x); }
  return h;
}

it("mirror snapshots and initial pull", async () => {
  const f = await setup();
  const out: any = {};
  for (const role of ["owner", "artist_relations", "intern"]) {
    const u = as(f.t, role);
    const snap = await snapAll(u);
    const r: any = { tables: Object.keys(snap).length, snapHits: {} };
    for (const [tb, docs] of Object.entries(snap)) { const h = hits(docs); if (h.length) r.snapHits[tb] = h; }
    r.snapSessions = (snap.sessions ?? []).map((d: any) => ({ title: d.title, notes: d.notes, customService: d.customService, gearRequestNote: d.gearRequestNote }));
    r.snapSongs = (snap.songs ?? []).map((d: any) => ({ title: d.title, brief: d.brief, refs: d.referenceTracks }));
    r.snapProjects = (snap.projects ?? []).map((d: any) => ({ name: d.name, notes: d.notes }));
    r.snapTasks = (snap.projectTasks ?? []).map((d: any) => d.title);
    r.snapArtists = (snap.artists ?? []).map((d: any) => d.name).sort();
    const pull: any = await u.query(api.sync.pullChanges, { cursor: null, limit: 500 } as never);
    r.pullCursor = pull.cursor; r.pullHits = groupHits(pull);
    r.pullTables = [...new Set(pull.changes.map((c: any) => c.table))];
    out[role] = r;
  }
  await dump("mirror-98e0", out);
  expect(1).toBe(1);
});

it("real changes through mutations, then pull", async () => {
  const f = await setup();
  const { t } = f;
  const out: any = {};
  const TXT = "call (555) 0177 or yara.walk@walkin-qa.test";
  // 1. take cursors
  const taskId = await t.run(async (ctx) => (await ctx.db.query("projectTasks").first())!._id);
  const cur: any = {};
  for (const role of ["owner", "artist_relations", "intern"]) {
    const p: any = await as(t, role).query(api.sync.pullChanges, { cursor: null, limit: 500 } as never);
    cur[role] = p.cursor;
  }
  // 2. mutate through real mutations as owner
  const owner = as(t, "owner");
  const muts: any = {};
  const m = async (k: string, p: Promise<any>) => { try { muts[k] = { ok: true, r: JSON.stringify(await p)?.slice(0, 120) }; } catch (e) { muts[k] = { err: String(e).slice(0, 160) }; } };
  await m("sessions.create (new walk-in session, title carries contacts)", owner.mutation(api.sessions.create, { title: "New Yara session " + TXT, artistId: f.ids.w2, serviceType: "mixing", roomId: f.roomId, startTime: f.start + 4 * 86_400_000, endTime: f.start + 4 * 86_400_000 + 3600_000 } as never));
  await m("sessions.setStatus confirmed (patches existing walk-in session)", owner.mutation(api.sessions.setStatus, { id: f.sessionId, status: "confirmed" } as never));
  await m("projects.updateTask", owner.mutation(api.projects.updateTask, { id: taskId, title: "Updated task " + TXT } as never));
  out.mutations = muts;
  // new walk-in session inserted after cursor, via real mutation if possible, else db
  // direct db inserts do not fire the changeLog trigger; a later real mutation touches them so pull must carry them
  await m("songs.update again (touch)", owner.mutation(api.songs.update, { id: f.songId, brief: "Updated brief again " + TXT } as never));
  for (const role of ["owner", "artist_relations", "intern"]) {
    const u = as(t, role);
    const r: any = {};
    const pull: any = await u.query(api.sync.pullChanges, { cursor: cur[role], limit: 500 } as never);
    r.changed = pull.changes.map((c: any) => `${c.table}:${c.op ?? ""}:${c.deleted ? "del" : ""}`);
    r.hits = groupHits(pull);
    r.docs = pull.changes.map((c: any) => ({ table: c.table, title: c.doc?.title, notes: c.doc?.notes, gearRequestNote: c.doc?.gearRequestNote, brief: c.doc?.brief, name: c.doc?.name, body: c.doc?.body }));
    r.cursor = pull.cursor;
    // epoch: m4 cursor built from the issued tag
    const [ts, at, ...rest] = String(cur[role]).split(":");
    const tag = rest.join(":");
    r.issuedTag = tag;
    r.usable_current = await u.query(api.sync.cursorIsUsable, { cursor: cur[role] } as never);
    for (const old of ["m2", "m3", "m4"]) r[`usable_${old}`] = await u.query(api.sync.cursorIsUsable, { cursor: `${ts}:${at}:${tag.replace(/^m5\./, old + ".")}` } as never);
    const p4: any = await u.query(api.sync.pullChanges, { cursor: `${ts}:${at}:${tag.replace(/^m5\./, "m4.")}`, limit: 500 } as never).catch((e: any) => ({ ERROR: String(e).slice(0, 120) }));
    r.pull_with_m4 = p4.ERROR ? p4 : { n: p4.changes?.length, hits: groupHits(p4), reset: p4.reset ?? p4.resync ?? null, keys: Object.keys(p4) };
    out[role] = r;
  }
  await dump("pull-98e0", out);
  expect(1).toBe(1);
});
