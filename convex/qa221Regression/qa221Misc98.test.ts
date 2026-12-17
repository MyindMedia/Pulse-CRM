/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY - NOT COMMITTED
import { it, expect } from "vitest";
import { api } from "../_generated/api";
import { setup, as, dump } from "./qa221Fixture";
it("misc", async () => {
  const f = await setup();
  const out: any = { invoicePayAnon: await f.t.query(api.invoicePay.get, { invoiceId: f.invoiceId } as never) };
  for (const role of ["owner", "intern", "agency_staff", "agency_billing"]) {
    const u = as(f.t, role); const o: any = {};
    const c = async (k: string, p: Promise<any>) => { try { o[k] = await p; } catch (e) { o[k] = { ERROR: String(e).slice(0, 100) }; } };
    await c("invoicePay.get", u.query(api.invoicePay.get, { invoiceId: f.invoiceId } as never));
    await c("invoices.get", u.query(api.invoices.get, { id: f.invoiceId } as never));
    await c("artists.list", u.query(api.artists.list, {} as never));
    await c("waitlist.list", u.query(api.waitlist.list, {} as never));
    await c("projects.get", u.query(api.projects.get, { id: f.projectId } as never));
    await c("songs.get", u.query(api.songs.get, { id: f.songId } as never));
    await c("sessions.get", u.query(api.sessions.get, { id: f.sessionId } as never));
    out[role] = o;
  }
  await dump("misc-98e0", out);
  expect(1).toBe(1);
});
