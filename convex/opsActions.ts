/* ============================================================
   Ops Autopilot - the approval queue + audited execution.

   `opsBrain` proposes actions; this module is how a human (or, for
   graduated types, the autopilot) acts on them. Execution runs through
   the same notify/email/session seams the rest of the product uses and
   always writes an activity + audit trail. Execution is idempotent:
   re-running an already-executed action is a no-op.
   ============================================================ */
import { v } from "convex/values";
import { internalQuery, internalAction } from "./_generated/server";
import { internalMutation, mutation, query } from "./functions";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { invoicePayUrl } from "./lib/links";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { currentOrg, currentActor } from "./lib/tenant";
import { resolveViewer } from "./lib/access";
import {
  canSeeWalkInContacts,
  scrubWalkInText,
  walkInArtistsOf,
  walkInForRecipient,
} from "./lib/visitorContacts";
import { requireCapability } from "./lib/access";
import { sendEmail, studioReplyTo } from "./lib/email";
import { studioEmailHtml } from "./lib/emailTemplates/layout";
import { recordApprovalLearning, recordDismissLearning } from "./predictions";
import { approvePost } from "./marketing/posts";
import { declineWaitingPromo } from "./promos";
import { deliverGapDeal } from "./gapDeals";
import { isAccountingType } from "./lib/agentScope";
import { roomBusyIntervals, sessionHoldsSlot } from "./lib/roomBusy";
import {
  approveAccountingAction,
  dismissAccountingAction,
  snoozeAccountingAction,
  viewerMaySeeMoney,
} from "./accountingAgent";

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

// Open row statuses for dedupe: matches upsertProposed's OPEN set (not just
// proposed/snoozed). An approved-but-unexecuted row is still open work; a
// second sweep must not duplicate the promo/post/inbox card it produced.
const OPEN_ACTION_STATUSES = new Set(["proposed", "approved", "snoozed", "executing"]);

async function hasOpenDedupe(ctx: QueryCtx | MutationCtx, orgId: string, dedupeKey: string): Promise<boolean> {
  const existing = await ctx.db
    .query("opsActions")
    .withIndex("by_org_dedupe", (q) => q.eq("orgId", orgId).eq("dedupeKey", dedupeKey))
    .collect();
  return existing.some((r) => OPEN_ACTION_STATUSES.has(r.status));
}

/** Open queue for the active org: proposed actions plus snoozes that are due. */
export const list = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const orgId = await currentOrg(ctx);
    const now = Date.now();
    // Money items are for people who may see the books; everyone else's inbox
    // simply does not contain them.
    const seesMoney = await viewerMaySeeMoney(ctx);
    const rows = (await ctx.db
      .query("opsActions")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .order("desc")
      .take(500)).filter((r) => seesMoney || !isAccountingType(r.type));
    const shown = rows
      .filter((r) => r.status === "proposed" || (r.status === "snoozed" && (r.snoozeUntil ?? 0) <= now))
      .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.createdAt - a.createdAt)
      .slice(0, limit ?? 30);
    // Proposed emails carry the recipient (`to`) and may quote it. A caller
    // without visitors.read does not get a walk-in's email or phone (#221 M2).
    const caps = (await resolveViewer(ctx)).capabilities as ReadonlySet<string>;
    if (canSeeWalkInContacts(caps)) return shown;
    const walkIns = await walkInArtistsOf(ctx, orgId);
    if (walkIns.length === 0) return shown;
    const ids = new Set(walkIns.map((a) => a._id as string));
    return shown.map((r) => {
      let title = r.title;
      for (const w of walkIns) title = scrubWalkInText(title, w);
      const payload = r.payload;
      if (payload.kind !== "email") return title === r.title ? r : { ...r, title };
      const linked = r.entityType === "artist" && !!r.entityId && ids.has(r.entityId);
      const toWalkIn = linked || walkInForRecipient(walkIns, payload.to) !== null;
      let subject = payload.subject, body = payload.body;
      for (const w of walkIns) {
        subject = scrubWalkInText(subject, w);
        body = scrubWalkInText(body, w);
      }
      const next = { ...payload, subject, body };
      if (toWalkIn) delete next.to;
      return { ...r, title, payload: next };
    });
  },
});

/** Badge counts for the nav. */
export const counts = query({
  args: {},
  handler: async (ctx) => {
    const orgId = await currentOrg(ctx);
    const now = Date.now();
    const seesMoney = await viewerMaySeeMoney(ctx);
    const rows = (await ctx.db
      .query("opsActions")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .order("desc")
      .take(500)).filter((r) => seesMoney || !isAccountingType(r.type));
    const open = rows.filter((r) => r.status === "proposed" || (r.status === "snoozed" && (r.snoozeUntil ?? 0) <= now));
    return { open: open.length, high: open.filter((r) => r.priority === "high").length };
  },
});

/** Internal: fetch one action for the executor. */
export const getInternal = internalQuery({
  args: { id: v.id("opsActions") },
  handler: async (ctx, { id }) => {
    const action = await ctx.db.get(id);
    if (!action) return null;
    const org = await ctx.db.query("orgs").withIndex("by_org", (q) => q.eq("orgId", action.orgId)).first();
    return { ...action, orgName: org?.name ?? "Your studio", replyTo: studioReplyTo(org) };
  },
});

/** Internal: true when an open row (proposed/approved/snoozed/executing)
 * already carries this dedupeKey. AI drafters that must create side effects
 * (a Promo, a Draft post) before the opsActions row itself exists need to
 * check first, so a duplicate isn't left orphaned when the row is skipped. */
export const openDedupeExists = internalQuery({
  args: { orgId: v.string(), dedupeKey: v.string() },
  handler: async (ctx, { orgId, dedupeKey }) => hasOpenDedupe(ctx, orgId, dedupeKey),
});

/** Internal: insert one rule-sourced opsActions row, skipping when an open
 * row with the same dedupeKey already exists. Mirrors upsertProposed's
 * insert shape for the single-candidate case (currently: AI social drafts). */
export const insertInternal = internalMutation({
  args: {
    orgId: v.string(),
    type: v.literal("social_post_draft"),
    priority: v.union(v.literal("low"), v.literal("medium"), v.literal("high")),
    title: v.string(),
    rationale: v.string(),
    entityType: v.optional(v.string()),
    entityId: v.optional(v.string()),
    payload: v.object({ kind: v.literal("social_post"), postId: v.id("socialPosts") }),
    dedupeKey: v.string(),
  },
  handler: async (ctx, args) => {
    if (await hasOpenDedupe(ctx, args.orgId, args.dedupeKey)) return null;
    return await ctx.db.insert("opsActions", {
      ...args,
      status: "proposed",
      autonomy: false,
      source: "rule",
      createdAt: Date.now(),
    });
  },
});

/** Internal: apply an OpenAI-written draft to a still-open action. The rule
 * layer always seeds a deterministic fallback first; this upgrades the body
 * in place once the LLM responds. Skips actions a human has already acted on.
 *  - `body` rewrites an email payload's body (and subject when given).
 *  - `artifactId` links a rich aiArtifacts row (prep packet / recap / triage). */
export const applyEnrichment = internalMutation({
  args: {
    id: v.id("opsActions"),
    body: v.optional(v.string()),
    subject: v.optional(v.string()),
    rationale: v.optional(v.string()),
    artifactId: v.optional(v.id("aiArtifacts")),
    model: v.optional(v.string()),
  },
  handler: async (ctx, { id, body, subject, rationale, artifactId, model }) => {
    const action = await ctx.db.get(id);
    if (!action) return;
    if (action.status !== "proposed" && action.status !== "snoozed") return; // human already acted
    const patch: Record<string, unknown> = { source: "openai" };
    if (model) patch.model = model;
    if (rationale) patch.rationale = rationale;
    if (artifactId) patch.artifactId = artifactId;
    if (body && action.payload.kind === "email") {
      patch.payload = { ...action.payload, body, ...(subject ? { subject } : {}) };
      // Jev's label described the old words; the new ones get their own.
      patch.draftCheck = undefined;
    }
    await ctx.db.patch(id, patch);
  },
});

/** Internal: gather the entity facts the LLM enricher needs for one action.
 * Returns null when the action is gone or already decided so the enricher can
 * cheaply skip it. Kept here (not aiContext) to respect file ownership. */
/** Uniform (all-optional) context shape so the Node enricher can read any
 * field without TS narrowing the union away. */
export type EnrichmentContext = {
  id: Id<"opsActions">;
  orgId: string;
  orgName: string;
  type: string;
  title: string;
  payloadKind: string;
  to?: string;
  subject?: string;
  fallbackBody?: string;
  payLink?: string; // direct invoice payment URL (payment_reminder)
  // artist
  artistName?: string;
  artistEmail?: string;
  genres?: string[];
  source?: string;
  // session
  session?: { title: string; serviceType: string; startTime: number; endTime: number; notes?: string };
  artistGenres?: string[];
  roomName?: string;
  engineerName?: string;
  gear?: string[];
  sampleRate?: string;
  bitDepth?: string;
  monitoring?: string;
  // song
  songTitle?: string;
  stage?: string;
  isrc?: string;
  iswc?: string;
  splitStatus?: string;
  openNotes?: { timestampSec: number; body: string; authorName: string }[];
};

export const enrichmentContext = internalQuery({
  args: { id: v.id("opsActions") },
  handler: async (ctx, { id }): Promise<EnrichmentContext | null> => {
    const action = await ctx.db.get(id);
    if (!action) return null;
    if (action.status !== "proposed" && action.status !== "snoozed") return null;

    const orgRow = await ctx.db
      .query("orgs")
      .withIndex("by_org", (q) => q.eq("orgId", action.orgId))
      .first();

    const out: EnrichmentContext = {
      id,
      orgId: action.orgId,
      orgName: orgRow?.name ?? "the studio",
      type: action.type,
      title: action.title,
      payloadKind: action.payload.kind,
      to: action.payload.kind === "email" ? action.payload.to : undefined,
      subject: action.payload.kind === "email" ? action.payload.subject : undefined,
      fallbackBody: action.payload.kind === "email" ? action.payload.body : undefined,
    };

    // Artist-anchored actions.
    if (action.entityType === "artist" && action.entityId) {
      const artist = await ctx.db.get(action.entityId as Id<"artists">);
      out.artistName = artist?.name;
      out.artistEmail = artist?.email;
      out.genres = artist?.genres ?? [];
      out.source = artist?.source;
      return out;
    }

    // Invoice-anchored actions (payment reminders) - attach the pay link.
    if (action.entityType === "invoice" && action.entityId) {
      out.payLink = invoicePayUrl(action.entityId);
      return out;
    }

    // Session-anchored actions (prep packet, recap, no-show).
    if (action.entityType === "session" && action.entityId) {
      const session = await ctx.db.get(action.entityId as Id<"sessions">);
      if (!session) return out;
      const [artist, song, room, engineer, log] = await Promise.all([
        ctx.db.get(session.artistId),
        session.songId ? ctx.db.get(session.songId) : null,
        session.roomId ? ctx.db.get(session.roomId) : null,
        session.engineerId ? ctx.db.get(session.engineerId) : null,
        ctx.db.query("engineeringLogs").withIndex("by_session", (q) => q.eq("sessionId", session._id)).first(),
      ]);
      let gear: string[] = [];
      if (session.roomId) {
        const rows = await ctx.db
          .query("equipment")
          .withIndex("by_org_room", (q) => q.eq("orgId", action.orgId).eq("installedInRoomId", session.roomId))
          .collect();
        gear = rows.map((g) => g.name).slice(0, 8);
      }
      out.session = {
        title: session.title,
        serviceType: session.serviceType,
        startTime: session.startTime,
        endTime: session.endTime,
        notes: session.notes,
      };
      out.artistName = artist?.name;
      out.artistEmail = artist?.email;
      out.artistGenres = artist?.genres ?? [];
      out.songTitle = song?.title;
      out.roomName = room?.name;
      out.engineerName = engineer?.name;
      out.gear = gear;
      out.sampleRate = log?.sampleRate;
      out.bitDepth = log?.bitDepth;
      out.monitoring = log?.monitoring;
      return out;
    }

    // Song-anchored actions (revision triage, rights metadata, split sheet).
    if (action.entityType === "song" && action.entityId) {
      const song = await ctx.db.get(action.entityId as Id<"songs">);
      if (!song) return out;
      const comments = await ctx.db
        .query("revisionComments")
        .withIndex("by_song", (q) => q.eq("songId", song._id))
        .collect();
      out.openNotes = comments
        .filter((c) => !c.resolved)
        .sort((a, b) => a.timestampSec - b.timestampSec)
        .slice(0, 30)
        .map((c) => ({ timestampSec: c.timestampSec, body: c.body, authorName: c.authorName }));
      const sheet = await ctx.db
        .query("splitSheets")
        .withIndex("by_song", (q) => q.eq("songId", song._id))
        .first();
      out.songTitle = song.title;
      out.stage = song.stage;
      out.isrc = song.isrc;
      out.iswc = song.iswc;
      out.splitStatus = sheet?.status;
      return out;
    }

    return out;
  },
});

/** Bump the per-type trust counters that drive autonomy graduation. */
async function bumpTrust(ctx: MutationCtx, orgId: string, actionType: string, kind: "approved" | "dismissed") {
  const row = await ctx.db
    .query("opsAutonomy")
    .withIndex("by_org_type", (q) => q.eq("orgId", orgId).eq("actionType", actionType))
    .first();
  if (!row) {
    await ctx.db.insert("opsAutonomy", {
      orgId,
      actionType,
      mode: "manual",
      approvedCount: kind === "approved" ? 1 : 0,
      dismissedCount: kind === "dismissed" ? 1 : 0,
    });
    return;
  }
  await ctx.db.patch(row._id, {
    approvedCount: row.approvedCount + (kind === "approved" ? 1 : 0),
    dismissedCount: row.dismissedCount + (kind === "dismissed" ? 1 : 0),
  });
}

/** Approve a queued action -> schedule execution. Accepts an optional
 * user-edited body: the inbox lets staff tweak the AI draft before it sends.
 * The edit is persisted to `editedBody` and used as the sent email body. */
export const approve = mutation({
  args: { id: v.id("opsActions"), editedBody: v.optional(v.string()) },
  handler: async (ctx, { id, editedBody }) => {
    const action = await ctx.db.get(id);
    if (!action) throw new Error("Not found");
    await requireCapability(ctx, "ops.action.approve", { orgId: action.orgId, entityId: id });
    // Money items run through the Accounting agent's own approval path, which
    // needs an owner or manager seat and posts through the ledger API.
    if (isAccountingType(action.type)) return await approveAccountingAction(ctx, id);
    if (action.status !== "proposed" && action.status !== "snoozed") {
      throw new Error(`Cannot approve an action that is ${action.status}`);
    }
    const actor = await currentActor(ctx);

    // If the user edited the draft, persist it and fold it into the payload so
    // the executor sends exactly what they approved.
    const trimmed = editedBody?.trim();
    const patch: Record<string, unknown> = { status: "approved", decidedAt: Date.now(), decidedBy: actor };
    if (trimmed) {
      patch.editedBody = trimmed;
      if (action.payload.kind === "email" && trimmed !== action.payload.body) {
        patch.payload = { ...action.payload, body: trimmed };
      }
      if (action.payload.kind === "sms_blast" && trimmed !== action.payload.body) {
        // One text, not a thread: keep the studio's line short.
        if (trimmed.length > 300) throw new Error("Keep the deal text under 300 characters.");
        patch.payload = { ...action.payload, body: trimmed };
      }
    }

    if (action.payload.kind === "social_post") {
      // Approving the inbox card approves the post itself. approvePost()
      // enforces the post's own guards at THIS point: draft/failed status,
      // at least one connected account picked, OK-to-feature, and the
      // monthly cap metered once per period. Account ownership (that every
      // accountId is this org's own, never a foreign org's) is not checked
      // here - that guard lives downstream, in payloadContext/schedule
      // (posts.ts), which runs later when the scheduled action fires.
      await approvePost(ctx, action.orgId, action.payload.postId, actor);
    }

    await ctx.db.patch(id, patch);
    await bumpTrust(ctx, action.orgId, action.type, "approved");
    // Learning loop: an owner edit becomes a style note the enricher reuses.
    await recordApprovalLearning(ctx, action, trimmed);
    await ctx.scheduler.runAfter(0, internal.opsActions.execute, { id });
  },
});

/** Dismiss a queued action. */
export const dismiss = mutation({
  args: { id: v.id("opsActions") },
  handler: async (ctx, { id }) => {
    const action = await ctx.db.get(id);
    if (!action) throw new Error("Not found");
    await requireCapability(ctx, "ops.action.approve", { orgId: action.orgId, entityId: id });
    if (isAccountingType(action.type)) return await dismissAccountingAction(ctx, id);
    const actor = await currentActor(ctx);
    await ctx.db.patch(id, { status: "dismissed", decidedAt: Date.now(), decidedBy: actor });
    // Declining a suggested promo post declines its promo too: it stays off.
    if (action.payload.kind === "social_post") {
      const post = await ctx.db.get(action.payload.postId);
      if (post?.promoId && post.orgId === action.orgId) await declineWaitingPromo(ctx, action.orgId, post.promoId);
    }
    await bumpTrust(ctx, action.orgId, action.type, "dismissed");
    await recordDismissLearning(ctx, action);
  },
});

/** Snooze a queued action until a later time. */
export const snooze = mutation({
  args: { id: v.id("opsActions"), until: v.number() },
  handler: async (ctx, { id, until }) => {
    const action = await ctx.db.get(id);
    if (!action) throw new Error("Not found");
    await requireCapability(ctx, "ops.action.approve", { orgId: action.orgId, entityId: id });
    if (isAccountingType(action.type)) return await snoozeAccountingAction(ctx, id, until);
    await ctx.db.patch(id, { status: "snoozed", snoozeUntil: until });
  },
});

/** Internal: why an approved waitlist offer email should NOT go out now, or
 * null when it still should. Between proposal and approval the client may
 * have been texted about the same slot (smsFlows waitlist sweep), someone may
 * have claimed it, or it may have been rebooked; an email offering it then
 * would be wrong. */
export const waitlistOfferBlocker = internalQuery({
  args: { id: v.id("opsActions") },
  handler: async (ctx, { id }): Promise<string | null> => {
    const action = await ctx.db.get(id);
    if (!action || action.payload.kind !== "email" || !action.payload.waitlistEntryId) return null;
    const entry = await ctx.db.get(action.payload.waitlistEntryId);
    if (!entry || entry.orgId !== action.orgId) return "waitlist entry is gone";
    if (entry.status !== "waiting" && entry.status !== "notified") {
      return `waitlist entry is ${entry.status}`;
    }
    const sessionId = action.entityId ? ctx.db.normalizeId("sessions", action.entityId) : null;
    const session = sessionId ? await ctx.db.get(sessionId) : null;
    if (!session || session.orgId !== action.orgId) return "the slot no longer exists";
    if (session.startTime < Date.now()) return "the slot has already started";
    if (sessionHoldsSlot(session)) return "the session is back on the calendar";
    const prompts = await ctx.db
      .query("smsPrompts")
      .withIndex("by_session", (q) => q.eq("sessionId", session._id))
      .take(100);
    const claims = prompts.filter((p) => p.kind === "waitlist_claim");
    if (claims.some((p) => p.status === "answered")) return "the slot was already claimed by text";
    if (claims.some((p) => p.artistId === entry.artistId)) return "the client was already offered this slot by text";
    if (session.roomId) {
      const busy = await roomBusyIntervals(ctx, {
        orgId: action.orgId,
        roomId: session.roomId,
        from: session.startTime,
        to: session.endTime,
        excludeSessionId: session._id,
      });
      if (busy.some((b) => b.kind === "session")) return "the slot was booked by someone else";
    }
    return null;
  },
});

/** Internal: execute an approved action. Idempotent; fully audited. */
export const execute = internalAction({
  args: { id: v.id("opsActions") },
  handler: async (ctx, { id }) => {
    const action = await ctx.runQuery(internal.opsActions.getInternal, { id });
    if (!action || action.status === "executed") return;
    // A waitlist offer whose slot was claimed, texted or rebooked meanwhile is
    // closed as noted instead of sending a stale "slot just opened" email.
    if (action.payload.kind === "email" && action.payload.waitlistEntryId) {
      const blocker = await ctx.runQuery(internal.opsActions.waitlistOfferBlocker, { id });
      if (blocker) {
        await ctx.runMutation(internal.opsActions.finalize, { id, skippedReason: blocker });
        return;
      }
    }
    let emailStatus: "sent" | "failed" | "simulated" | undefined;
    if (action.payload.kind === "email" && action.payload.to) {
      emailStatus = await sendEmail({
        to: action.payload.to,
        subject: action.payload.subject,
        // Branded studio-framed layout (escapes + linkifies internally).
        html: studioEmailHtml({ studioName: action.orgName, bodyText: action.payload.body }),
        // "Reply to this email and we will lock it in" must reach the studio.
        replyTo: action.replyTo,
      });
    }
    await ctx.runMutation(internal.opsActions.finalize, { id, emailStatus });
  },
});

/** Internal: record execution side effects + audit, flip status. */
export const finalize = internalMutation({
  args: {
    id: v.id("opsActions"),
    emailStatus: v.optional(v.union(v.literal("sent"), v.literal("failed"), v.literal("simulated"))),
    // Set when execute chose not to send (see waitlistOfferBlocker).
    skippedReason: v.optional(v.string()),
  },
  handler: async (ctx, { id, emailStatus, skippedReason }) => {
    const action = await ctx.db.get(id);
    if (!action || action.status === "executed") return;

    let result = "noted";
    const p = action.payload;
    if (skippedReason) {
      // Nothing was sent: no notifications row, no entry change.
      result = `noted: not sent, ${skippedReason}`;
    } else if (p.kind === "email") {
      await ctx.db.insert("notifications", {
        orgId: action.orgId,
        channel: "email",
        recipient: p.to ?? "",
        subject: p.subject,
        body: p.body,
        kind: p.notifyKind,
        status: emailStatus ?? "simulated",
      });
      // Mirror an autopilot email onto the client's own Messages thread so the
      // record shows every email - human-sent or AI-sent - in one place.
      if (action.entityType === "artist" && action.entityId) {
        const artistId = ctx.db.normalizeId("artists", action.entityId);
        const artist = artistId ? await ctx.db.get(artistId) : null;
        if (artist && artist.orgId === action.orgId) {
          await ctx.db.insert("clientMessages", {
            orgId: action.orgId,
            artistId: artist._id,
            direction: "out",
            subject: p.subject,
            body: p.body,
            channel: "internal",
            status: emailStatus ?? "simulated",
            sentBy: action.decidedBy ?? "Autopilot",
          });
        }
      }
      // A waitlist offer: only now has the client been told, so only now is
      // their entry "notified" (waitlist.proposeWaitlistFill leaves it waiting).
      if (p.waitlistEntryId && emailStatus !== "failed") {
        const entry = await ctx.db.get(p.waitlistEntryId);
        if (entry && entry.orgId === action.orgId && (entry.status === "waiting" || entry.status === "notified")) {
          await ctx.db.patch(entry._id, { status: "notified", lastNotifiedAt: Date.now() });
        }
      }
      result = `email ${emailStatus ?? "simulated"} to ${p.to ?? "n/a"}`;
    } else if (p.kind === "session_status") {
      const session = await ctx.db.get(p.sessionId);
      if (session && session.orgId === action.orgId) {
        await ctx.db.patch(p.sessionId, { status: p.newStatus });
        result = `session -> ${p.newStatus}`;
      } else {
        result = "session not found";
      }
    } else if (p.kind === "sms_blast") {
      // Deal text (gapDeals.ts): consent, STOP, cap, window and the room are
      // re-checked now. Outside 10am-7pm it waits, still approved.
      const out = await deliverGapDeal(ctx, action, p);
      if ("retryAt" in out) {
        await ctx.scheduler.runAt(out.retryAt, internal.opsActions.execute, { id });
        return;
      }
      result = out.result;
    } else if (p.kind === "social_post") {
      // The post itself was already approved and scheduled in `approve`
      // (before this action was scheduled). No notifications row: the post's
      // own lifecycle (scheduled/published/failed) is the record of it.
      result = "Post approved and scheduled";
    }

    await ctx.db.insert("activity", {
      orgId: action.orgId,
      kind: `ops.${action.type}`,
      summary: skippedReason ? `Not sent (${skippedReason}): ${action.title}` : `Autopilot: ${action.title}`,
      actorName: action.decidedBy ?? "Autopilot",
      entityType: action.entityType,
      entityId: action.entityId,
      accent: "gold",
    });
    await ctx.db.insert("auditEvents", {
      orgId: action.orgId,
      viewerType: "studio_member",
      viewerId: action.decidedBy ?? "autopilot",
      action: `ops.execute.${action.type}`,
      resource: id,
      result: "allow",
      reason: action.autonomy ? "autopilot" : "approved",
    });
    await ctx.db.patch(id, { status: "executed", executedAt: Date.now(), result });
  },
});

/* ============================================================
   Autonomy graduation (Phase 3)
   ============================================================ */

/** Action types the owner could safely graduate to auto-execute:
 * approved >= 5 times with a low dismiss rate, still in manual mode. */
export const suggestions = query({
  args: {},
  handler: async (ctx) => {
    const orgId = await currentOrg(ctx);
    const rows = await ctx.db
      .query("opsAutonomy")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .collect();
    return rows
      .filter((r) => {
        const total = r.approvedCount + r.dismissedCount;
        return r.mode === "manual" && r.approvedCount >= 5 && total > 0 && r.dismissedCount / total < 0.2;
      })
      .map((r) => ({ actionType: r.actionType, approvedCount: r.approvedCount, dismissedCount: r.dismissedCount }));
  },
});

/** Flip an action type between manual and auto. */
export const setMode = mutation({
  args: { actionType: v.string(), mode: v.union(v.literal("manual"), v.literal("auto")) },
  handler: async (ctx, { actionType, mode }) => {
    const orgId = await currentOrg(ctx);
    await requireCapability(ctx, "ops.autonomy.manage", { orgId });
    // Accounting never graduates to auto: its only autonomy is the studio
    // policy (exact receipt links under auto_trusted).
    if (isAccountingType(actionType)) throw new Error("Accounting items cannot be set to auto. Use the Accounting agent's autonomy setting.");
    const row = await ctx.db
      .query("opsAutonomy")
      .withIndex("by_org_type", (q) => q.eq("orgId", orgId).eq("actionType", actionType))
      .first();
    if (row) await ctx.db.patch(row._id, { mode });
    else await ctx.db.insert("opsAutonomy", { orgId, actionType, mode, approvedCount: 0, dismissedCount: 0 });
  },
});
