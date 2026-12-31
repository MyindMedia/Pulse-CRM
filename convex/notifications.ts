import { internalQuery, internalAction } from "./_generated/server";
import { internalMutation, query } from "./functions";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { currentOrg, currentMoneySight } from "./lib/tenant";
import { redactActivity, redactMessages } from "./lib/money";
import { AccessError, resolveViewer } from "./lib/access";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import {
  canSeeWalkInContacts,
  isWalkInClient,
  scrubWalkInText,
  walkInArtistsOf,
  walkInForRecipient,
} from "./lib/visitorContacts";
import { sendEmail, studioReplyTo } from "./lib/email";
import { studioEmailHtml } from "./lib/emailTemplates/layout";
import { sendSms } from "./lib/sms";

/* Notifications - the confirmation / reminder log. Written by the notify()
   seam, DELIVERED by the `deliver` action below (Resend email / configured
   SMS provider), and surfaced read-only in the internal Bookings view. */

export const _get = internalQuery({
  args: { id: v.id("notifications") },
  handler: async (ctx, { id }) => {
    const n = await ctx.db.get(id);
    if (!n) return null;
    const org = await ctx.db.query("orgs").withIndex("by_org", (q) => q.eq("orgId", n.orgId)).first();
    return { ...n, orgName: org?.name ?? "Your studio", replyTo: studioReplyTo(org) };
  },
});

export const _setStatus = internalMutation({
  args: {
    id: v.id("notifications"),
    status: v.union(v.literal("simulated"), v.literal("sent"), v.literal("failed")),
  },
  handler: async (ctx, { id, status }) => {
    await ctx.db.patch(id, { status });
  },
});

/** Actually deliver a queued notification. Email goes out via Resend, SMS via
    the configured provider; either helper degrades to "simulated" when its
    provider isn't configured, so unconfigured deployments just keep the log. */
export const deliver = internalAction({
  args: { id: v.id("notifications") },
  handler: async (ctx, { id }) => {
    const n = await ctx.runQuery(internal.notifications._get, { id });
    if (!n) return;
    let status: "sent" | "failed" | "simulated";
    if (n.channel === "email") {
      // Branded studio-framed email (escapes + linkifies pay URLs internally).
      const html = studioEmailHtml({ studioName: n.orgName, bodyText: n.body });
      // Replies go to the studio: the bodies say "Reply to this email".
      status = await sendEmail({ to: n.recipient, subject: n.subject, html, replyTo: n.replyTo });
    } else {
      status = await sendSms({ to: n.recipient, body: n.body });
    }
    await ctx.runMutation(internal.notifications._setStatus, { id, status });
  },
});

export const recent = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const orgId = await currentOrg(ctx);
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .order("desc")
      .take(limit ?? 30);
    // Walk-in recipients are hidden from interns; money rows are invoices.read only.
    return redactMessages(await hideWalkInRecipients(ctx, orgId, rows), await currentMoneySight(ctx));
  },
});

/* The transactional events worth pushing to a teammate's phone in-app: money
   landing, sessions moving, and cancellations. Filtered from the org-wide
   `activity` log so the bell's "Activity" view stays signal, not noise. */
const NOTEWORTHY_ACTIVITY = new Set([
  "booking.created",
  "booking.held",
  "booking.forfeited",
  "session.created",
  "session.confirmed",
  "session.completed",
  "session.assigned",
  "invoice.paid",
  "payment.received",
  "shift.cancelled",
  "staff.clocked_in",
  "staff.clocked_out",
  "engineer.requested",
  "engineer.confirmed",
  "engineer.declined",
]);

/** Recent noteworthy activity (bookings, payments, completions, cancellations)
    for the in-app notification bell. Studio-member scoped via currentOrg. */
export const activityFeed = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    // Shell-chrome read: degrade instead of throw while auth settles.
    let orgId: string;
    try {
      orgId = await currentOrg(ctx);
    } catch (e) {
      if (e instanceof AccessError) return [];
      throw e;
    }
    // Over-fetch then filter so we still surface a full page of noteworthy rows
    // even when chatty low-signal activity dominates the raw log.
    const rows = await ctx.db
      .query("activity")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .order("desc")
      .take(150);
    const noteworthy = rows.filter((r) => NOTEWORTHY_ACTIVITY.has(r.kind));
    return redactActivity(noteworthy, await currentMoneySight(ctx)).slice(0, limit ?? 20);
  },
});

export const forSession = query({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, { sessionId }) => {
    const orgId = await currentOrg(ctx);
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .collect();
    return redactMessages(
      await hideWalkInRecipients(
        ctx,
        orgId,
        rows
          .filter((r) => r.orgId === orgId)
          .sort((a, b) => b._creationTime - a._creationTime),
      ),
      await currentMoneySight(ctx),
    );
  },
});

/** Confirmation and reminder logs store the client's email or phone as
 *  `recipient`, and the body can repeat it. For a caller without
 *  visitors.read, a walk-in's recipient is blanked and their email and
 *  phone are scrubbed from the subject and body (#221 M2). */
async function hideWalkInRecipients(
  ctx: QueryCtx,
  orgId: string,
  rows: Doc<"notifications">[],
): Promise<Doc<"notifications">[]> {
  if (rows.length === 0) return rows;
  const caps = (await resolveViewer(ctx)).capabilities as ReadonlySet<string>;
  if (canSeeWalkInContacts(caps)) return rows;
  const walkIns = await walkInArtistsOf(ctx, orgId);
  if (walkIns.length === 0) return rows;
  return Promise.all(
    rows.map(async (n) => {
      let artist: Doc<"artists"> | null = null;
      if (n.sessionId) {
        const s = await ctx.db.get(n.sessionId);
        const a = s?.artistId ? await ctx.db.get(s.artistId) : null;
        if (a && isWalkInClient(a)) artist = a;
      }
      artist ??= walkInForRecipient(walkIns, n.recipient);
      if (!artist) {
        // No linked walk-in, but the text may still quote one.
        let subject = n.subject, body = n.body, recipient = n.recipient;
        for (const w of walkIns) {
          subject = scrubWalkInText(subject, w);
          body = scrubWalkInText(body, w);
          recipient = scrubWalkInText(recipient, w);
        }
        return { ...n, subject, body, recipient: recipient.includes("[hidden]") ? "" : recipient };
      }
      return {
        ...n,
        recipient: "",
        subject: scrubWalkInText(n.subject, artist),
        body: scrubWalkInText(n.body, artist),
      };
    }),
  );
}
