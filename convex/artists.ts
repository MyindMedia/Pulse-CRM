import { query } from "./_generated/server";
import { stampContact } from "./lib/agentAutoSend";
import { mutation } from "./functions";
import { v } from "convex/values";
import { resolveViewer } from "./lib/access";
import { currentOrgWithCapability, DEMO_ORG } from "./lib/tenant";
import { normalizeEmail } from "./lib/emailKey";

import { moneySight, redactMoney, redactEach } from "./lib/money";
import { isClient } from "./lib/catalogArtists";
import {
  canSeeWalkInContacts,
  excludeWalkInContacts,
  isWalkInClient,
} from "./lib/visitorContacts";
const artistTypeV = v.union(
  v.literal("artist"),
  v.literal("producer"),
  v.literal("band"),
  v.literal("label"),
  v.literal("songwriter"),
  v.literal("other"),
);
const statusV = v.union(v.literal("lead"), v.literal("active"), v.literal("dormant"), v.literal("vip"));

export const list = query({
  args: { status: v.optional(statusV), search: v.optional(v.string()) },
  handler: async (ctx, { status, search }) => {
    const viewer = await resolveViewer(ctx);
    const orgId = viewer.orgId ?? DEMO_ORG;
    let rows;
    if (search && search.trim()) {
      rows = await ctx.db
        .query("artists")
        .withSearchIndex("search_name", (q) => q.search("name", search).eq("orgId", orgId))
        .take(60);
    } else if (status) {
      rows = await ctx.db
        .query("artists")
        .withIndex("by_org_status", (q) => q.eq("orgId", orgId).eq("status", status))
        .collect();
    } else {
      rows = await ctx.db
        .query("artists")
        .withIndex("by_org", (q) => q.eq("orgId", orgId))
        .collect();
    }
    rows = excludeWalkInContacts(rows.filter(isClient), viewer.capabilities);
    const sight = moneySight(viewer.capabilities);
    // Ranked by what a client is worth only for someone allowed to know it.
    const ordered = sight.money
      ? rows.sort((a, b) => b.lifetimeValueCents - a.lifetimeValueCents)
      : rows.sort((a, b) => a.name.localeCompare(b.name));
    return redactEach("artists", ordered, sight);
  },
});

export const roster = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await resolveViewer(ctx);
    const orgId = viewer.orgId ?? DEMO_ORG;
    const rows = await ctx.db
      .query("artists")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .collect();
    return excludeWalkInContacts(rows.filter(isClient), viewer.capabilities)
      .map((r) => ({ _id: r._id, name: r.name, type: r.type, avatarColor: r.avatarColor }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const get = query({
  args: { id: v.id("artists") },
  handler: async (ctx, { id }) => {
    const viewer = await resolveViewer(ctx);
    const orgId = viewer.orgId ?? DEMO_ORG;
    const artist = await ctx.db.get(id);
    if (!artist || artist.orgId !== orgId) return null;
    // Same as a missing contact: do not leak that a walk-in exists, and
    // do not return their name, email or phone.
    if (!canSeeWalkInContacts(viewer.capabilities) && isWalkInClient(artist)) return null;

    const [songs, sessions, invoices] = await Promise.all([
      ctx.db.query("songs").withIndex("by_org_artist", (q) => q.eq("orgId", orgId).eq("artistId", id)).collect(),
      ctx.db.query("sessions").withIndex("by_artist", (q) => q.eq("artistId", id)).collect(),
      ctx.db.query("invoices").withIndex("by_artist", (q) => q.eq("artistId", id)).collect(),
    ]);

    const outstanding = invoices
      .filter((i) => i.status === "sent" || i.status === "viewed" || i.status === "overdue")
      .reduce((s, i) => s + i.amountCents, 0);

    const sight = moneySight(viewer.capabilities);
    // Invoices and the balance belong to whoever may see money. Everyone else
    // gets the relationship: the songs and the sessions, without their figures.
    if (!sight.money) {
      return {
        ...redactMoney("artists", artist, sight),
        songs,
        sessions: redactEach("sessions", sessions, sight),
        invoices: [] as typeof invoices,
        outstandingCents: null,
      };
    }
    return { ...artist, songs, sessions, invoices, outstandingCents: outstanding as number | null };
  },
});

export const counts = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await resolveViewer(ctx);
    const orgId = viewer.orgId ?? DEMO_ORG;
    const rows = excludeWalkInContacts(
      (await ctx.db.query("artists").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect()).filter(isClient),
      viewer.capabilities,
    );
    return {
      total: rows.length,
      lead: rows.filter((r) => r.status === "lead").length,
      active: rows.filter((r) => r.status === "active").length,
      vip: rows.filter((r) => r.status === "vip").length,
      dormant: rows.filter((r) => r.status === "dormant").length,
    };
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    type: artistTypeV,
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    location: v.optional(v.string()),
    genres: v.optional(v.array(v.string())),
    status: v.optional(statusV),
    source: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const orgId = await currentOrgWithCapability(ctx, "artists.edit");
    const id = await ctx.db.insert("artists", {
      orgId,
      name: args.name,
      type: args.type,
      email: normalizeEmail(args.email) || undefined,
      phone: args.phone,
      contactOnFile: stampContact(undefined, { email: args.email, phone: args.phone }, Date.now()),
      location: args.location,
      genres: args.genres ?? [],
      tags: [],
      status: args.status ?? "lead",
      source: args.source,
      lifetimeValueCents: 0,
      sessionCount: 0,
      reliability: "solid",
      lastContactAt: Date.now(),
    });
    await ctx.db.insert("activity", {
      orgId,
      kind: "artist.created",
      summary: `${args.name} added to the roster`,
      entityType: "artist",
      entityId: id,
      accent: "gold",
    });
    return id;
  },
});

export const update = mutation({
  args: {
    id: v.id("artists"),
    name: v.optional(v.string()),
    status: v.optional(statusV),
    notes: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    reliability: v.optional(v.union(v.literal("solid"), v.literal("watch"), v.literal("flagged"))),
    instagram: v.optional(v.string()),
    spotify: v.optional(v.string()),
    // Marketing: the artist agreed to be named in the studio's posts. Gates
    // approving a "client win" post in convex/marketing/posts.ts.
    okToFeature: v.optional(v.boolean()),
  },
  handler: async (ctx, { id, ...patch }) => {
    const orgId = await currentOrgWithCapability(ctx, "artists.edit");
    const artist = await ctx.db.get(id);
    if (!artist || artist.orgId !== orgId) throw new Error("Not found");
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    await ctx.db.patch(id, clean);
  },
});

export const remove = mutation({
  args: { id: v.id("artists") },
  handler: async (ctx, { id }) => {
    const orgId = await currentOrgWithCapability(ctx, "artists.edit");
    const artist = await ctx.db.get(id);
    if (!artist || artist.orgId !== orgId) throw new Error("Not found");
    await ctx.db.delete(id);
  },
});
