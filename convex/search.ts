import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { currentOrg, currentOrgWithCapability } from "./lib/tenant";
import { orgGate } from "./lib/tier";
import { capabilitiesForTier } from "./lib/entitlements";
import { isClient } from "./lib/catalogArtists";
import { effectiveStatus } from "./invoices";
import {
  PALETTE_LIMIT,
  invoiceExactNumbers,
  invoiceSearchTerms,
  orderSessions,
  paletteTerm,
  selectInvoices,
  sortClients,
} from "./lib/paletteSearch";
import type { CapabilityKey } from "./lib/pricing";
import type { Capability } from "./lib/accessTypes";

/* The Cmd-K palette's search. One query, called only after the person has typed
   two or more characters and paused (the browser debounces it).

   Bounded on every path: each read is a search index or a by_artist index
   with .take(); nothing here collects a table. Org-scoped on every filter.
   Invoices are looked up only for someone holding invoices.read, decided here
   and not in the browser - without it the invoices branch never runs and the
   reply carries an empty list. Sessions never carry rates, deposits or
   balances, and clients never carry lifetime value. */

/** A client's upcoming (and recent past) bookings, or recent invoices, to
 *  pull in per matching client name, and how many matching clients we follow.
 *  5 clients × (5 upcoming + 5 past) is bounded. */
const CLIENTS_FOLLOWED = 5;
const PER_CLIENT = 5;

const EMPTY = { clients: [], sessions: [], invoices: [], songs: [] };

/** Is the module on for this studio: bought with its tier and not switched
 *  off. The same two questions requireCapability asks for a gated read. */
function moduleOn(gate: { tier: Parameters<typeof capabilitiesForTier>[0]; disabled: Set<string> }, key: CapabilityKey) {
  return capabilitiesForTier(gate.tier).has(key) && !gate.disabled.has(key);
}

/** One capability, answered yes or no. A refusal (missing capability, plan
 *  without the module, module off) is a "no" so the palette keeps working;
 *  anything else is a real fault and still throws. */
async function may(ctx: QueryCtx, capability: Capability): Promise<boolean> {
  try {
    await currentOrgWithCapability(ctx, capability);
    return true;
  } catch (err) {
    if (err instanceof ConvexError) return false;
    throw err;
  }
}

export const commandPalette = query({
  args: { q: v.string() },
  handler: async (ctx, { q }) => {
    const term = paletteTerm(q);
    if (!term) return EMPTY;

    const orgId = await currentOrg(ctx);
    const gate = await orgGate(ctx, orgId);
    // Each group needs the module on for the studio AND the role's read
    // capability. invoices.read is the one the spec names; the others keep the
    // palette from offering what the role's own screens would refuse.
    const clientsOn = moduleOn(gate, "clients") && (await may(ctx, "artists.read"));
    const sessionsOn = moduleOn(gate, "calendar") && (await may(ctx, "sessions.read"));
    const songsOn = moduleOn(gate, "songs") && (await may(ctx, "songs.read"));
    const invoicesOn = moduleOn(gate, "payments") && (await may(ctx, "invoices.read"));

    // Clients are searched when any of clients, sessions or invoices will use
    // them: a booking and an invoice are both found by their client's name.
    let artistHits: Doc<"artists">[] = [];
    if (clientsOn || sessionsOn || invoicesOn) {
      // A little over the cap so catalog-only import rows dropped by isClient
      // don't leave the group short. Still bounded.
      const rows = await ctx.db
        .query("artists")
        .withSearchIndex("search_name", (s) => s.search("name", term).eq("orgId", orgId))
        .take(PALETTE_LIMIT * 2);
      // The index already filters by org; the check here is the second lock.
      artistHits = sortClients(
        rows.filter((a) => a.orgId === orgId && isClient(a)),
        term,
      ).slice(0, PALETTE_LIMIT);
    }
    const followed = artistHits.slice(0, CLIENTS_FOLLOWED);
    const nameOf = new Map<Id<"artists">, string>(artistHits.map((a) => [a._id, a.name]));

    const clients = clientsOn
      ? artistHits.map((a) => ({ _id: a._id, name: a.name, type: a.type, status: a.status }))
      : [];

    // ── Sessions: by title, plus each matching client's soonest upcoming
    //    (then most recent past) bookings. Date.now() is only used to split
    //    upcoming from past in this short-lived search; it is not a write. ──
    let sessions: { _id: Id<"sessions">; title: string; clientName: string; startTime: number; status: Doc<"sessions">["status"] }[] = [];
    if (sessionsOn) {
      const now = Date.now();
      const [byTitle, ...byClient] = await Promise.all([
        ctx.db
          .query("sessions")
          .withSearchIndex("search_title", (s) => s.search("title", term).eq("orgId", orgId))
          .take(PALETTE_LIMIT),
        ...followed.map((a) => sessionsForArtist(ctx, a._id, now)),
      ]);
      const seen = new Set<Id<"sessions">>();
      const merged: Doc<"sessions">[] = [];
      for (const s of [...byTitle, ...byClient.flat()]) {
        if (s.orgId !== orgId || seen.has(s._id)) continue;
        seen.add(s._id);
        merged.push(s);
      }
      const capped = orderSessions(merged, now).slice(0, PALETTE_LIMIT);
      // Names for title hits whose client wasn't among the name hits.
      const missing = [...new Set(capped.map((s) => s.artistId).filter((id) => !nameOf.has(id)))];
      const fetched = await Promise.all(missing.map((id) => ctx.db.get(id)));
      for (const a of fetched) if (a && a.orgId === orgId) nameOf.set(a._id, a.name);
      sessions = capped.map((s) => ({
        _id: s._id,
        title: s.title,
        clientName: nameOf.get(s.artistId) ?? "Unknown",
        startTime: s.startTime,
        status: s.status,
      }));
    }

    // ── Invoices: only with invoices.read ──
    let invoices: { _id: Id<"invoices">; number: string; clientName: string; status: string; amountCents: number }[] = [];
    if (invoicesOn) {
      const [byNumber, byExact, ...byClient] = await Promise.all([
        Promise.all(
          invoiceSearchTerms(term).map((t) =>
            ctx.db
              .query("invoices")
              .withSearchIndex("search_number", (s) => s.search("number", t).eq("orgId", orgId))
              .take(PALETTE_LIMIT),
          ),
        ).then((arr) => arr.flat()),
        Promise.all(
          invoiceExactNumbers(term).map((n) =>
            ctx.db
              .query("invoices")
              .withIndex("by_org_number", (i) => i.eq("orgId", orgId).eq("number", n))
              .take(1),
          ),
        ).then((arr) => arr.flat()),
        ...followed.map((a) =>
          ctx.db.query("invoices").withIndex("by_artist", (i) => i.eq("artistId", a._id)).order("desc").take(PER_CLIENT),
        ),
      ]);
      const seen = new Set<Id<"invoices">>();
      const merged: Doc<"invoices">[] = [];
      for (const inv of [...byExact, ...byNumber, ...byClient.flat()]) {
        if (inv.orgId !== orgId || seen.has(inv._id)) continue;
        seen.add(inv._id);
        merged.push(inv);
      }
      // Exact number, then prefix, then the rest (newest first), then the cap.
      // Ranking happens before the cap so INV-0042 is not pushed out by newer hits.
      // A number query also drops rows that only matched the token `inv`.
      const capped = selectInvoices(merged, term).slice(0, PALETTE_LIMIT);
      const missing = [...new Set(capped.map((i) => i.artistId).filter((id) => !nameOf.has(id)))];
      const fetched = await Promise.all(missing.map((id) => ctx.db.get(id)));
      for (const a of fetched) if (a && a.orgId === orgId) nameOf.set(a._id, a.name);
      invoices = capped.map((i) => ({
        _id: i._id,
        number: i.number,
        clientName: nameOf.get(i.artistId) ?? "Unknown",
        status: effectiveStatus(i),
        amountCents: i.amountCents,
      }));
    }

    // ── Songs ──
    const songs = songsOn
      ? (
          await ctx.db
            .query("songs")
            .withSearchIndex("search_title", (s) => s.search("title", term).eq("orgId", orgId))
            .take(PALETTE_LIMIT)
        )
          .filter((s) => s.orgId === orgId)
          .sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }))
          .map((s) => ({ _id: s._id, title: s.title, stage: s.stage }))
      : [];

    return { clients, sessions, invoices, songs };
  },
});

/** Soonest upcoming bookings for one client, then the most recently past,
 *  each capped. Uses by_artist_start so a newly created far-future session
 *  cannot hide the one that is actually next. */
async function sessionsForArtist(ctx: QueryCtx, artistId: Id<"artists">, now: number) {
  const [upcoming, past] = await Promise.all([
    ctx.db
      .query("sessions")
      .withIndex("by_artist_start", (q) => q.eq("artistId", artistId).gte("startTime", now))
      .order("asc")
      .take(PER_CLIENT),
    ctx.db
      .query("sessions")
      .withIndex("by_artist_start", (q) => q.eq("artistId", artistId).lt("startTime", now))
      .order("desc")
      .take(PER_CLIENT),
  ]);
  return [...upcoming, ...past];
}

