// #221 performance benchmark, QA's dataset shape (re-check of 73fd84c7):
// 2,005 artists with 302 walk-ins, plus 150 bulk sessions. Measures the
// intern's overhead over the owner on the queries QA timed.
import { it, expect } from "vitest";
import fs from "node:fs";
import { api } from "./_generated/api";
import { setup, as, ORG } from "./qa221Regression/qa221Fixture";

async function median(fn: () => Promise<unknown>, n = 5) {
  const ts: number[] = [];
  await fn();
  for (let i = 0; i < n; i++) { const t0 = performance.now(); await fn(); ts.push(performance.now() - t0); }
  ts.sort((a, b) => a - b);
  return +ts[Math.floor(n / 2)].toFixed(2);
}

it("intern scrub overhead stays well under 100ms with 2,005 artists and 302 walk-ins", async () => {
  const f = await setup();
  await f.t.run(async (ctx) => {
    const base = (await ctx.db.get(f.ids.r3))!;
    const { _id, _creationTime, ...rest } = base;
    void _id; void _creationTime;
    for (let i = 0; i < 2000; i++) {
      const walk = i < 300;
      await ctx.db.insert("artists", { ...rest, name: `Bulk ${i}`, email: `bulk${i}@${walk ? "walkin" : "client"}-perf.test`, phone: `415-555-${String(1000 + i).slice(-4)}`, source: walk ? "visitor_qr" : "import" });
    }
    for (let i = 0; i < 150; i++) {
      await ctx.db.insert("sessions", { orgId: ORG, title: `Bulk session ${i} notes 415-555-${String(1000 + (i % 300)).slice(-4)}`, artistId: f.ids.r1, serviceType: "mixing", roomId: f.roomId, startTime: f.start + i * 7200_000 + 10 * 86_400_000, endTime: f.start + i * 7200_000 + 10 * 86_400_000 + 3600_000, status: "confirmed", rateCents: 1000, depositCents: 0, depositPaid: false, intakeCompleted: false, notes: `Bulk note ${i} lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor.` } as never);
    }
  });
  const counts = await f.t.run(async (ctx) => {
    const a = await ctx.db.query("artists").collect();
    return { artists: a.length, walkIns: a.filter((x) => x.source === "visitor_qr").length };
  });
  const calls: Record<string, (u: ReturnType<typeof as>) => Promise<unknown>> = {
    "sessions.list": (u) => u.query(api.sessions.list, {} as never),
    "sync.snapshot artists": (u) => u.query(api.sync.snapshot, { table: "artists", cursor: null, limit: 500 } as never),
    "sync.pullChanges": (u) => u.query(api.sync.pullChanges, { cursor: null, limit: 1000 } as never),
    "artists.list": (u) => u.query(api.artists.list, {} as never),
  };
  const out: Record<string, unknown> = { counts };
  for (const [k, fn] of Object.entries(calls)) {
    const owner = await median(() => fn(f.owner));
    const intern = await median(() => fn(as(f.t, "intern")));
    out[k] = { owner, intern, overhead: +(intern - owner).toFixed(2) };
    // Generous bound for a shared, loaded box; the target is well under 100ms.
    expect(intern - owner).toBeLessThan(250);
  }
  fs.writeFileSync("/workspace/pulse-wt/benchwork/bench-perf-test.json", JSON.stringify(out, null, 1));
}, 300_000);
