/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY - NOT COMMITTED.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump } from "./qa221Fixture";
it("feed", async () => {
  const f = await setup();
  const out: any = {};
  for (const role of ["owner", "intern"]) {
    const u = as(f.t, role);
    try { out[role] = (await u.query(api.activity.recent, { limit: 50 } as never) as any[]).map((a) => a.summary); } catch (e) { out[role] = String(e).slice(0, 120); }
    try { out[role + ".notificationsActivity"] = await u.query(api.notifications.activityFeed, {} as never); } catch (e) { out[role + ".notificationsActivity"] = String(e).slice(0, 120); }
  }
  await dump("feed-98e0", out);
  expect(1).toBe(1);
});
