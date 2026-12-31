/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY - NOT COMMITTED.
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump } from "./qa221Fixture";
it("epoch", async () => {
  const f = await setup();
  const out: any = {};
  for (const role of ["owner", "artist_relations", "intern"]) {
    const u = as(f.t, role);
    const p: any = await u.query(api.sync.pullChanges, { cursor: null, limit: 500 } as never);
    const cur: string = p.cursor;
    const tag = cur.split(":").slice(2).join(":");
    const [ts, at] = cur.split(":");
    const r: any = { issuedCursorTag: tag };
    r.current = await u.query(api.sync.cursorIsUsable, { cursor: cur } as never);
    for (const old of ["m2", "m3"]) r[old] = await u.query(api.sync.cursorIsUsable, { cursor: `${ts}:${at}:${tag.replace(/^m4\./, old + ".")}` } as never);
    out[role] = r;
  }
  await dump("epoch-98e0", out);
  expect(1).toBe(1);
});
