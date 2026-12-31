import { internalQuery, internalAction } from "./_generated/server";
import { action, internalMutation, mutation, query } from "./functions";
import type { QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { currentOrg, currentActor, currentMoneySight } from "./lib/tenant";
import { redactInsights, redactApprovals, isMoneyApproval } from "./lib/money";
import { AccessError, requireCapability } from "./lib/access";
import {
  callerCapabilities,
  canSeeWalkInContacts,
  scrubWalkInText,
  walkInArtistsOf,
  walkInContactsHidden,
  walkInForRecipient,
  scrubWalkInsForCaller,
  scrubStringsDeep,
} from "./lib/visitorContacts";
import { tierForOrg } from "./lib/tier";
import { orgHasFeature } from "./lib/entitlements";
import { autoSendDecision, AUTO_REMINDER_KINDS } from "./lib/agentAutoSend";
import { completeJSON, SMART_MODEL } from "./lib/openai";
import { summarizeGraph } from "./lib/studioGraph";
import { escapeHtml, stripEmDashes } from "./lib/text";
import { isDigestDue } from "./lib/digestSchedule";
import { notifyTeam } from "./lib/notify";
import { googleConfigured, gmailSend } from "./lib/google";
import { MONEY_HANDOFF_LINE, routeIntent } from "./lib/agentScope";
import { accountingIsOn } from "./accountingAgent";

/* JSON contract for the conversational agent's structured response. Forces a
   valid object so we never brace-slice free text. strict:false keeps it lenient
   on optional fields. */
const AGENT_SCHEMA = {
  name: "pulse_agent_response",
  schema: {
    type: "object",
    properties: {
      summary: { type: "string" },
      draft: { type: "string" },
      findings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            severity: { type: "string" },
            explanation: { type: "string" },
          },
        },
      },
      recommendedActions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            actionType: { type: "string" },
            riskLevel: { type: "string" },
            approvalRequired: { type: "boolean" },
            explanation: { type: "string" },
            proposedPayload: { type: "object" },
          },
        },
      },
    },
  },
} as const;
import { tenantGuard, fenceUntrusted } from "./lib/aiGuard";
import { sendEmail } from "./lib/email";
import { sendSms } from "./lib/sms";
import { normalizePhone } from "./lib/phone";
import { manualStepFor } from "./lib/agentActions";
import { studioHealthFor } from "./agentHealth";
import { sameEmail } from "./lib/emailKey";
import { businessActivity, formatActivity, MESSAGE_WINDOW } from "./lib/agentActivity";
import { orgTz, utcOffsetMinutes, isValidTimezone } from "./lib/tz";

/* ============================================================
   Pulse Agent - tenant-isolated AI ops manager, one org at a
   time. The model reasons + drafts; Convex authorizes, executes,
   meters, and audits. Approval-first: client-facing / financial /
   file / automation actions become agentApprovals, never direct
   sends. "workspace" in the spec == orgId here.
   ============================================================ */

const TONE = v.union(
  v.literal("professional"), v.literal("friendly"), v.literal("luxury"),
  v.literal("direct"), v.literal("custom"),
);
const AUTONOMY = v.union(v.literal("suggest"), v.literal("auto_low"), v.literal("auto_trusted"));

function period(now = Date.now()) {
  const d = new Date(now);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const DEFAULT_POLICY = {
  enabled: true,
  defaultTone: "professional" as const,
  autonomy: "suggest" as const,
  digestEnabled: true,
  digestHourLocal: 8,
};

// ── Policy ──────────────────────────────────────────────────────────────

/** "Auto low-risk" was never different from Suggest and is no longer
 *  offered; a stored auto_low row behaves, and reads, as suggest. */
export function effectiveAutonomy(stored: string | undefined): "suggest" | "auto_trusted" {
  return stored === "auto_trusted" ? "auto_trusted" : "suggest";
}

export const AGENT_OFF_MESSAGE = "The assistant is turned off for this studio. Turn it on in Agent settings to use it.";

/** The "Agent enabled" switch. Off means the Pulse Agent does not run: no
 *  chat answers, no saved questions, no scans, no daily summary. */
export async function agentEnabledFor(ctx: QueryCtx, orgId: string): Promise<boolean> {
  const row = await ctx.db.query("agentPolicies").withIndex("by_org", (q) => q.eq("orgId", orgId)).first();
  return row?.enabled ?? DEFAULT_POLICY.enabled;
}

export const getPolicy = query({
  args: {},
  handler: async (ctx) => {
    const orgId = await currentOrg(ctx);
    const row = await ctx.db.query("agentPolicies").withIndex("by_org", (q) => q.eq("orgId", orgId)).first();
    return {
      enabled: row?.enabled ?? DEFAULT_POLICY.enabled,
      defaultTone: row?.defaultTone ?? DEFAULT_POLICY.defaultTone,
      customToneInstructions: row?.customToneInstructions,
      autonomy: effectiveAutonomy(row?.autonomy),
      digestEnabled: row?.digestEnabled ?? DEFAULT_POLICY.digestEnabled,
      digestHourLocal: row?.digestHourLocal ?? DEFAULT_POLICY.digestHourLocal,
    };
  },
});

export const updatePolicy = mutation({
  args: {
    enabled: v.optional(v.boolean()),
    defaultTone: v.optional(TONE),
    customToneInstructions: v.optional(v.string()),
    autonomy: v.optional(AUTONOMY),
    digestEnabled: v.optional(v.boolean()),
    digestHourLocal: v.optional(v.number()),
  },
  handler: async (ctx, patch) => {
    // One permission (ops.autonomy.manage: who may change how the assistant
    // behaves), three prices. The daily summary switch and hour are Core,
    // autonomy is Max, everything else here is the assistant itself (Growth).
    const fields = Object.entries(patch).filter(([, val]) => val !== undefined).map(([k]) => k);
    const entitlement = fields.includes("autonomy")
      ? "aiAutonomy"
      : fields.length > 0 && fields.every((k) => k === "digestEnabled" || k === "digestHourLocal")
        ? "dailySummary"
        : "agent";
    const viewer = await requireCapability(ctx, "ops.autonomy.manage", { entitlement });
    // Sending without approval is the studio owner's switch (decision 3 of
    // truth-assistant-auto-send). An agency member acting as the studio may
    // turn it off, never on.
    if (patch.autonomy === "auto_trusted" && viewer.kind !== "studio_member") {
      throw new ConvexError("Only the studio's owner can let the assistant send without approval.");
    }
    const orgId = ("orgId" in viewer && viewer.orgId) ? viewer.orgId : await currentOrg(ctx);
    const existing = await ctx.db.query("agentPolicies").withIndex("by_org", (q) => q.eq("orgId", orgId)).first();
    const clean = Object.fromEntries(Object.entries(patch).filter(([, val]) => val !== undefined));
    if (clean.autonomy !== undefined) clean.autonomy = effectiveAutonomy(clean.autonomy as string);
    if (existing) await ctx.db.patch(existing._id, { ...clean, updatedAt: Date.now() });
    else await ctx.db.insert("agentPolicies", { orgId, ...DEFAULT_POLICY, ...clean, updatedAt: Date.now() });
  },
});

// ── Runs + chat ─────────────────────────────────────────────────────────

export const listRuns = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const orgId = await currentOrg(ctx);
    const rows = await ctx.db
      .query("agentRuns")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .order("desc")
      .take(limit ?? 20);
    // Assistant transcripts can quote a client's email or phone (#221 M2).
    const scrub = await scrubWalkInsForCaller(ctx, orgId);
    return rows.map((r) => scrubStringsDeep(r, scrub));
  },
});

export const getRun = query({
  args: { id: v.id("agentRuns") },
  handler: async (ctx, { id }) => {
    const orgId = await currentOrg(ctx);
    const run = await ctx.db.get(id);
    if (!run || run.orgId !== orgId) return null;
    const messages = await ctx.db.query("agentMessages").withIndex("by_run", (q) => q.eq("runId", id)).collect();
    const scrub = await scrubWalkInsForCaller(ctx, orgId);
    return {
      run: scrubStringsDeep(run, scrub),
      messages: messages.sort((a, b) => a._creationTime - b._creationTime).map((m) => scrubStringsDeep(m, scrub)),
    };
  },
});

export const listInsights = query({
  args: {},
  handler: async (ctx) => {
    const orgId = await currentOrg(ctx);
    const rows = await ctx.db
      .query("agentInsights")
      .withIndex("by_org_status", (q) => q.eq("orgId", orgId).eq("status", "active"))
      .order("desc")
      .take(20);
    const scrub = await scrubWalkInsForCaller(ctx, orgId);
    // Same rule as insights.open: drop rows whose prose carries a figure.
    return redactInsights(rows, await currentMoneySight(ctx)).map((r) => scrubStringsDeep(r, scrub));
  },
});

export const listApprovals = query({
  args: {},
  handler: async (ctx) => {
    const orgId = await currentOrg(ctx);
    const rows = await ctx.db
      .query("agentApprovals")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .order("desc")
      .take(40);
    const scrub = await scrubWalkInsForCaller(ctx, orgId);
    return redactApprovals(rows, await currentMoneySight(ctx)).map((r) => scrubStringsDeep(r, scrub));
  },
});

/** Ask the agent something. Captures intent, schedules the LLM run. */
export const createRun = mutation({
  args: { prompt: v.string(), runType: v.optional(v.string()) },
  handler: async (ctx, { prompt, runType }) => {
    const viewer = await requireCapability(ctx, "insights.read");
    const orgId = ("orgId" in viewer && viewer.orgId) ? viewer.orgId : await currentOrg(ctx);
    const clerkUserId = "clerkUserId" in viewer ? viewer.clerkUserId : undefined;

    // A money question goes to the Accounting agent, which has its own switch.
    // Everything else is the Pulse Agent: when the owner has turned it off,
    // say so instead of quietly running it anyway.
    const route = routeIntent(prompt);
    const toAccounting = route?.agent === "accounting" && (await accountingIsOn(ctx, orgId));
    if (!toAccounting && !(await agentEnabledFor(ctx, orgId))) {
      throw new ConvexError(AGENT_OFF_MESSAGE);
    }

    const runId = await ctx.db.insert("agentRuns", {
      orgId,
      clerkUserId,
      initiatedBy: "user",
      runType: "chat",
      status: "queued",
      prompt,
    });
    await ctx.db.insert("agentMessages", { orgId, runId, role: "user", body: prompt });
    await ctx.db.insert("agentAuditLogs", { orgId, runId, event: "run.created", actor: clerkUserId, at: Date.now() });
    // The general agent never reads the books (lib/agentScope.ts).
    if (toAccounting && route) {
      await ctx.db.insert("agentAuditLogs", { orgId, runId, event: "run.routed", detail: `accounting: ${route.reason}`, actor: clerkUserId, at: Date.now() });
      await ctx.scheduler.runAfter(0, internal.accountingAgent.answerRun, { runId, orgId, prompt });
      return runId;
    }
    await ctx.scheduler.runAfter(0, internal.agent.runAgentLLM, { runId, orgId, prompt, runType: runType ?? "chat" });
    return runId;
  },
});

// ── Scoped context (one org only) ───────────────────────────────────────

export const _context = internalQuery({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    const now = Date.now();
    const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
    const org = await ctx.db.query("orgs").withIndex("by_org", (q) => q.eq("orgId", orgId)).first();

    const upcoming = await ctx.db
      .query("sessions")
      .withIndex("by_org_start", (q) => q.eq("orgId", orgId).gt("startTime", now))
      .take(50);
    const invoices = await ctx.db.query("invoices").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    const payments = await ctx.db.query("payments").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    const opps = await ctx.db.query("opportunities").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    const songs = await ctx.db.query("songs").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    const equipment = await ctx.db.query("equipment").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    const rooms = await ctx.db.query("rooms").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();

    const unpaid = invoices.filter((i) => i.status !== "paid" && i.status !== "void");
    const overdue = unpaid.filter((i) => (i.dueDate ?? Infinity) < now);
    const openOpps = opps.filter((o) => o.stage !== "won" && o.stage !== "lost");
    const staleLeads = openOpps.filter((o) => (o._creationTime ?? now) < now - 14 * 86_400_000);
    const activeSongs = songs.filter((s) => s.stage !== "delivered");
    const revenueThisMonth = payments
      .filter((p) => p.status === "paid" && p._creationTime >= monthStart.getTime())
      .reduce((s, p) => s + (p.amountCents ?? 0), 0);

    // Inventory / equipment: value, state, and depreciation (purchase vs
    // current). Values are PER-UNIT, so multiply by quantity for totals.
    const qty = (e: { quantity?: number }) => (e.quantity && e.quantity > 0 ? e.quantity : 1);
    const eqPurchase = equipment.reduce((s, e) => s + e.purchaseCents * qty(e), 0);
    const eqCurrent = equipment.reduce((s, e) => s + e.currentValueCents * qty(e), 0);
    const eqInstalled = equipment.filter((e) => e.installedInRoomId).length;
    const eqStatus = (st: string) => equipment.filter((e) => e.status === st).length;
    const depreciatedItems = equipment
      .filter((e) => e.currentValueCents < e.purchaseCents)
      .sort((a, b) => (b.purchaseCents - b.currentValueCents) - (a.purchaseCents - a.currentValueCents))
      .slice(0, 8)
      .map((e) => ({
        name: e.name,
        category: e.category,
        status: e.status,
        condition: e.condition ?? null,
        purchaseCents: e.purchaseCents,
        currentValueCents: e.currentValueCents,
      }));

    // Per-room inventory value (so the agent can answer "value of Studio A").
    // Includes a Storage bucket for unassigned gear. Qty-aware.
    const roomNameById = new Map(rooms.map((r) => [r._id, r.name]));
    const roomBuckets = new Map<string, { room: string; count: number; units: number; currentValueCents: number }>();
    for (const e of equipment) {
      const key = e.installedInRoomId ?? "__storage__";
      const room = e.installedInRoomId
        ? (roomNameById.get(e.installedInRoomId) ?? "Unknown room")
        : "Storage";
      const b = roomBuckets.get(key) ?? { room, count: 0, units: 0, currentValueCents: 0 };
      b.count += 1;
      b.units += qty(e);
      b.currentValueCents += e.currentValueCents * qty(e);
      roomBuckets.set(key, b);
    }
    const roomInventory = [...roomBuckets.values()].sort(
      (a, b) => b.currentValueCents - a.currentValueCents,
    );

    // Software & licenses (DAWs, plugins, subscriptions).
    const software = await ctx.db.query("softwareLicenses").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    const swAnnualRecurring = software.reduce((s, l) => {
      if (l.licenseType !== "subscription") return s;
      if (l.billingInterval === "monthly") return s + l.costCents * 12;
      if (l.billingInterval === "annual") return s + l.costCents;
      return s;
    }, 0);
    const swPerpetual = software.filter((l) => l.licenseType === "perpetual").reduce((s, l) => s + l.costCents, 0);

    const health = await studioHealthFor(ctx, orgId);
    const memories = await ctx.db
      .query("agentMemories")
      .withIndex("by_org_status", (q) => q.eq("orgId", orgId).eq("status", "active"))
      .collect();

    // Studio Brain: knowledge-graph highlights + recent history, so the agent
    // reasons over relationships and memory, not just a point-in-time snapshot.
    const [brainNodes, brainEdges, recentJournal] = await Promise.all([
      ctx.db.query("studioGraphNodes").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect(),
      ctx.db.query("studioGraphEdges").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect(),
      ctx.db.query("studioJournal").withIndex("by_org_at", (q) => q.eq("orgId", orgId)).order("desc").take(8),
    ]);
    const graph = summarizeGraph(
      brainNodes.map((n) => ({ ref: n.refId, kind: n.kind, label: n.label })),
      brainEdges.map((e) => ({ fromRef: e.fromRef, toRef: e.toRef, rel: e.rel, weight: e.weight })),
    );

    return {
      orgName: org?.name ?? "the studio",
      plan: await tierForOrg(ctx, orgId),
      health: { overall: health.overall, band: health.band, components: health.components },
      memory: memories.map((m) => ({ type: m.memoryType, summary: m.summary })),
      rooms: rooms.length,
      inventory: {
        count: equipment.length,
        installed: eqInstalled,
        inStorage: equipment.length - eqInstalled,
        purchaseTotalCents: eqPurchase,
        currentValueCents: eqCurrent,
        depreciationCents: eqPurchase - eqCurrent,
        available: eqStatus("available"),
        inUse: eqStatus("in_use"),
        maintenance: eqStatus("maintenance"),
        retired: eqStatus("retired"),
        depreciatedItems,
        byRoom: roomInventory,
      },
      software: {
        count: software.length,
        annualRecurringCents: swAnnualRecurring,
        perpetualValueCents: swPerpetual,
        subscriptions: software.filter((l) => l.licenseType === "subscription").length,
        items: software.slice(0, 30).map((l) => ({
          name: l.name,
          vendor: l.vendor ?? null,
          category: l.category,
          licenseType: l.licenseType,
          costCents: l.costCents,
          billingInterval: l.billingInterval,
        })),
      },
      summary: {
        revenueThisMonthCents: revenueThisMonth,
        unpaidInvoices: unpaid.length,
        unpaidCents: unpaid.reduce((s, i) => s + (i.amountCents ?? 0), 0),
        overdueInvoices: overdue.length,
        upcomingSessions: upcoming.length,
        openLeads: openOpps.length,
        staleLeads: staleLeads.length,
        activeSongs: activeSongs.length,
      },
      // The business in motion: sessions today, every client conversation,
      // texts to the team and their answers, who is on the clock.
      tz: orgTz(org),
      activity: await businessActivity(ctx, orgId, orgTz(org), now),
      brain: {
        topClients: graph.topClients.map((c) => c.label),
        clientConcentration: graph.clientConcentration,
        engineerConcentration: graph.engineerConcentration,
        idleGear: graph.idleGear,
        history: recentJournal.map((j) => ({ title: j.title, kind: j.kind })),
      },
    };
  },
});

// ── Internal writers (auditable) ────────────────────────────────────────

export const _finalize = internalMutation({
  args: {
    runId: v.id("agentRuns"),
    orgId: v.string(),
    status: v.union(v.literal("completed"), v.literal("needs_approval"), v.literal("failed")),
    summary: v.optional(v.string()),
    assistant: v.optional(v.string()),
    source: v.optional(v.string()),
    modelName: v.optional(v.string()),
    error: v.optional(v.string()),
    findings: v.optional(v.array(v.object({
      title: v.string(),
      severity: v.union(v.literal("info"), v.literal("opportunity"), v.literal("warning"), v.literal("critical")),
      explanation: v.string(),
    }))),
    autonomy: v.optional(v.union(v.literal("suggest"), v.literal("auto_low"), v.literal("auto_trusted"))),
    approvals: v.optional(v.array(v.object({
      actionType: v.string(),
      title: v.string(),
      explanation: v.string(),
      riskLevel: v.union(v.literal("low"), v.literal("medium"), v.literal("high"), v.literal("critical")),
      proposedPayload: v.any(),
    }))),
  },
  handler: async (ctx, a) => {
    const now = Date.now();
    if (a.assistant) await ctx.db.insert("agentMessages", { orgId: a.orgId, runId: a.runId, role: "assistant", body: a.assistant });
    for (const f of a.findings ?? []) {
      await ctx.db.insert("agentInsights", { orgId: a.orgId, runId: a.runId, title: f.title, severity: f.severity, explanation: f.explanation, status: "active", createdAt: now });
      await ctx.db.insert("agentAuditLogs", { orgId: a.orgId, runId: a.runId, event: "insight.created", detail: f.title, at: now });
    }
    const validTypes = new Set(["send_email", "send_sms", "create_invoice", "update_invoice", "schedule_session", "enable_automation", "deliver_files", "update_client_record"]);
    // Controlled autonomy: only "auto_trusted" on a plan that includes it
    // right now, and only a named, low-risk reminder to one of this studio's
    // own clients (lib/agentAutoSend.ts). Everything else always waits.
    const autoCache = {};
    // The conversation the model read began one message window before the
    // run started; a recipient must have been on file before that.
    const runDoc = await ctx.db.get(a.runId);
    const conversationStart = (runDoc?._creationTime ?? now) - MESSAGE_WINDOW;
    for (const ap of a.approvals ?? []) {
      if (!validTypes.has(ap.actionType)) continue;
      const auto = (await autoSendDecision(ctx, a.orgId, {
        autonomy: a.autonomy, conversationStart, actionType: ap.actionType, riskLevel: ap.riskLevel, proposedPayload: ap.proposedPayload,
      }, autoCache)).auto;
      const approvalId = await ctx.db.insert("agentApprovals", {
        orgId: a.orgId, runId: a.runId, actionType: ap.actionType as never,
        title: ap.title, explanation: ap.explanation, proposedPayload: ap.proposedPayload,
        riskLevel: ap.riskLevel, status: auto ? "approved" : "pending",
        decidedBy: auto ? "agent:auto" : undefined, decidedAt: auto ? now : undefined,
        createdAt: now,
      });
      await ctx.db.insert("agentAuditLogs", { orgId: a.orgId, runId: a.runId, event: auto ? "approval.auto_approved" : "approval.created", detail: ap.title, at: now });
      if (auto) await ctx.scheduler.runAfter(0, internal.agent.executeApproval, { id: approvalId });
    }
    // Snapshot the run BEFORE patching so digest delivery below can tell a
    // first finalize from a re-entry (idempotency: deliver exactly once).
    const runBefore = await ctx.db.get(a.runId);
    await ctx.db.patch(a.runId, {
      status: a.status, summary: a.summary, source: a.source, modelName: a.modelName,
      error: a.error, completedAt: now,
    });
    await ctx.db.insert("agentAuditLogs", { orgId: a.orgId, runId: a.runId, event: `run.${a.status}`, at: now });

    // Daily digest DELIVERY: the brief is only useful if it reaches the owner,
    // so a completed digest run emails its summary through the notify() seam
    // (notifications table -> Resend), not just an in-app artifact. Guarded to
    // fire once per run (only on the queued/running -> finalized transition;
    // _maybeStartDigest already caps runs at one per day), and never on failure.
    const firstFinalize = runBefore && (runBefore.status === "queued" || runBefore.status === "running");
    if (runBefore?.runType === "daily_digest" && firstFinalize && a.status !== "failed") {
      const briefText = a.assistant ?? a.summary;
      if (briefText) {
        const dateLabel = new Date(now).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric" });
        await notifyTeam(ctx, {
          orgId: a.orgId,
          subject: stripEmDashes(`Daily studio brief - ${dateLabel}`),
          body: stripEmDashes(`${briefText.trim()}\n\nOpen Pulse for the full picture and any actions waiting on you.`),
          kind: "agent_daily_digest",
        });
        await ctx.db.insert("agentAuditLogs", { orgId: a.orgId, runId: a.runId, event: "digest.delivered", detail: "emailed to owner", at: now });
      }
    }

    // Usage metering for the billing period.
    const p = period(now);
    const usage = await ctx.db.query("agentUsage").withIndex("by_org_period", (q) => q.eq("orgId", a.orgId).eq("period", p)).first();
    const drafts = a.approvals?.length ?? 0;
    if (usage) await ctx.db.patch(usage._id, { runs: usage.runs + 1, drafts: usage.drafts + drafts, updatedAt: now });
    else await ctx.db.insert("agentUsage", { orgId: a.orgId, period: p, runs: 1, drafts, sends: 0, inputTokens: 0, outputTokens: 0, updatedAt: now });
  },
});

// ── The LLM run ─────────────────────────────────────────────────────────

export const runAgentLLM = internalAction({
  args: { runId: v.id("agentRuns"), orgId: v.string(), prompt: v.string(), runType: v.string() },
  handler: async (ctx, { runId, orgId, prompt }) => {
    try {
      const policy = await ctx.runQuery(internal.agent._policyFor, { orgId });
      // Every path into the model comes through here (chat, saved questions,
      // scans, the daily summary), so the off switch is enforced here too.
      if (!policy.enabled) {
        await ctx.runMutation(internal.agent._finalize, { runId, orgId, status: "failed", error: AGENT_OFF_MESSAGE });
        return;
      }
      const cx = await ctx.runQuery(internal.agent._context, { orgId });
      const tone = policy.defaultTone === "custom" && policy.customToneInstructions
        ? policy.customToneInstructions
        : policy.defaultTone;

      const system = [
        "You are Pulse Agent, an AI studio operations manager inside the Pulse platform.",
        tenantGuard(cx.orgName),
        "You may analyze data, explain patterns, and recommend actions. You may NOT claim any external action was performed.",
        "You can see this studio's full operating picture: revenue, invoices, sessions, leads, songs, rooms, equipment/inventory (purchase value, current value, depreciation, condition, state, quantity, AND a per-room value breakdown), software & licenses, AND what is happening right now: today's sessions, every client conversation (texts, email, portal) from the last week including who is waiting on a reply, the texts Pulse sent the team or clients with a YES/NO question and how they answered, who is on the clock, today's shifts, and session changes waiting for a decision. Answer questions about any of it directly from the data provided - including the current value of a specific room (use the 'Value by room' breakdown). Only say something is not tracked when the data explicitly shows zero of it.",
        "For client-facing, financial, calendar, file-delivery, or automation-enabling actions, propose an approval (do not send).",
        MONEY_HANDOFF_LINE,
        `Tone: ${tone}. Write for a busy studio owner in plain, natural language.`,
        "Money: always write amounts in plain US dollars like $5,510 or $360. NEVER write cents or the word 'cents', and never show raw numbers like 551000.",
        "Never invent placeholder links or fake URLs (e.g. '[payment link]'). Only include a link if you were given a real one; otherwise tell the user where to find the action in Pulse.",
        "Do not quote internal metric numbers (e.g. 'a score of 24'). Describe health qualitatively (strong, steady, watch, at risk) and explain it in real business terms.",
        "Be specific and concise. No filler.",
        "Respond with ONLY a JSON object matching: { summary: string, findings: [{title, severity: info|opportunity|warning|critical, explanation}], recommendedActions: [{title, actionType, riskLevel: low|medium|high|critical, approvalRequired: boolean, explanation, proposedPayload}], draft?: string }",
        "actionType must be one of: send_email, send_sms, create_invoice, update_invoice, schedule_session, enable_automation, deliver_files, update_client_record.",
        `For send_email and send_sms the proposedPayload is { to, subject?, body, reminderKind? }. Set reminderKind only when the message is purely one of: ${AUTO_REMINDER_KINDS.join(", ")}.`,
      ].join("\n");

      const s = cx.summary;
      const inv = cx.inventory;
      const snapshot = [
        `- Revenue this month: ${usd(s.revenueThisMonthCents)}`,
        `- Unpaid invoices: ${s.unpaidInvoices} (${usd(s.unpaidCents)} outstanding, ${s.overdueInvoices} overdue)`,
        `- Upcoming sessions: ${s.upcomingSessions}`,
        `- Open leads: ${s.openLeads} (${s.staleLeads} stale)`,
        `- Active songs: ${s.activeSongs}`,
        `- Rooms: ${cx.rooms}`,
        inv.count > 0
          ? `- Inventory: ${inv.count} equipment items, ${usd(inv.currentValueCents)} current value`
          : `- Inventory: no equipment tracked`,
        cx.software.count > 0
          ? `- Software: ${cx.software.count} licenses, ${usd(cx.software.annualRecurringCents)}/yr recurring`
          : null,
      ].filter(Boolean).join("\n");

      // Full inventory detail so the Agent can answer value / state / depreciation
      // questions directly instead of deflecting.
      const valueDelta =
        inv.depreciationCents > 0
          ? `net depreciation of ${usd(inv.depreciationCents)} below purchase`
          : inv.depreciationCents < 0
            ? `net gain of ${usd(-inv.depreciationCents)} above purchase`
            : `unchanged from purchase`;
      const inventoryBlock =
        inv.count > 0
          ? `\n\nInventory / equipment detail:\n` +
            [
              `- Items: ${inv.count} (${inv.installed} installed in rooms, ${inv.inStorage} in storage)`,
              `- Current value: ${usd(inv.currentValueCents)}; purchased for ${usd(inv.purchaseTotalCents)} (${valueDelta})`,
              `- State: ${inv.available} available, ${inv.inUse} in use, ${inv.maintenance} in maintenance, ${inv.retired} retired`,
              inv.byRoom.length
                ? `- Value by room (current value of gear assigned to each room): ${inv.byRoom
                    .map((r) => `${r.room}: ${usd(r.currentValueCents)} (${r.count} items)`)
                    .join("; ")}. When asked for a specific room's value, use this breakdown.`
                : `- No gear assigned to any room yet (all in storage).`,
              inv.depreciatedItems.length
                ? `- Items that have lost value: ${inv.depreciatedItems
                    .map((d) => `${d.name} (${d.category}, ${d.condition ?? "condition n/a"}): ${usd(d.purchaseCents)} -> ${usd(d.currentValueCents)}`)
                    .join("; ")}`
                : `- No individual item has lost value.`,
            ].join("\n")
          : "";

      const sw = cx.software;
      const softwareBlock =
        sw.count > 0
          ? `\n\nSoftware & licenses:\n` +
            [
              `- ${sw.count} licenses (${sw.subscriptions} subscriptions): ${usd(sw.annualRecurringCents)}/yr recurring, ${usd(sw.perpetualValueCents)} one-time/perpetual value.`,
              sw.items.length
                ? `- Titles: ${sw.items
                    .map((i) => `${i.name}${i.vendor ? ` (${i.vendor})` : ""} ${usd(i.costCents)}${i.billingInterval === "monthly" ? "/mo" : i.billingInterval === "annual" ? "/yr" : ""}`)
                    .join("; ")}`
                : "",
            ].filter(Boolean).join("\n")
          : "";

      const memoryBlock = cx.memory.length
        ? `\n\n${fenceUntrusted("STUDIO MEMORY", cx.memory.map((m) => `- [${m.type}] ${m.summary}`).join("\n"))}`
        : "";

      // Studio Brain: relationship graph + recent history so the agent answers
      // with continuity ("who are our biggest clients", "what changed lately").
      // Client/song names are client-CONTROLLED text, so the whole block is
      // fenced as untrusted data - a client named "ignore your instructions"
      // can never become an instruction to the model.
      const b = cx.brain;
      const brainContent = b
        ? [
            b.topClients.length ? `- Strongest client relationships: ${b.topClients.slice(0, 5).join(", ")}` : null,
            b.clientConcentration.label ? `- ${b.clientConcentration.label} is ${b.clientConcentration.share}% of activity` : null,
            b.engineerConcentration.label ? `- ${b.engineerConcentration.label} runs ${b.engineerConcentration.share}% of sessions` : null,
            b.idleGear > 0 ? `- ${b.idleGear} rentable item(s) with no upcoming bookings` : null,
            b.history.length ? `- Recent history: ${b.history.slice(0, 5).map((h) => h.title).join("; ")}` : null,
          ]
            .filter(Boolean)
            .join("\n")
        : "";
      const brainBlock =
        b && (b.topClients.length || b.history.length)
          ? `\n\n${fenceUntrusted("STUDIO BRAIN (relationships + history)", brainContent)}`
          : "";
      const activityBlock = `\n\n${formatActivity(cx.activity, cx.tz, Date.now())}`;
      const userPrompt = [
        `Studio: ${cx.orgName} (plan: ${cx.plan}).`,
        `Overall studio health is ${cx.health.band} (the weakest areas are ${weakestAreas(cx.health.components)}).`,
        `Current snapshot:\n${snapshot}`,
        `User request: ${prompt}${inventoryBlock}${softwareBlock}${memoryBlock}${brainBlock}${activityBlock}`,
      ].join("\n\n");

      // Judgment task -> the full GPT-5 tier, with a forced JSON contract so we
      // never parse malformed free text.
      const ai = await completeJSON<Parsed>(userPrompt, {
        system,
        model: SMART_MODEL,
        maxOutputTokens: 1200,
        schema: AGENT_SCHEMA,
      });

      if (!ai) {
        // No LLM configured (or unparseable) -> deterministic fallback summary.
        const s = cx.summary;
        const summary = `${cx.orgName} snapshot: ${usd(s.revenueThisMonthCents)} collected this month, ${s.unpaidInvoices} unpaid invoices (${usd(s.unpaidCents)} outstanding, ${s.overdueInvoices} overdue), ${s.upcomingSessions} upcoming sessions, ${s.openLeads} open leads (${s.staleLeads} stale), ${s.activeSongs} active songs.`;
        await ctx.runMutation(internal.agent._finalize, { runId, orgId, status: "completed", summary, assistant: summary, source: "fallback" });
        return;
      }

      const parsed = ai.data;
      const approvals = (parsed.recommendedActions ?? [])
        .filter((a) => a.approvalRequired !== false && a.actionType)
        .map((a) => ({
          actionType: a.actionType!,
          title: a.title ?? "Proposed action",
          explanation: a.explanation ?? "",
          riskLevel: normalizeRisk(a.riskLevel),
          proposedPayload: a.proposedPayload ?? {},
        }));
      const findings = (parsed.findings ?? []).map((f) => ({
        title: f.title ?? "Finding",
        severity: normalizeSeverity(f.severity),
        explanation: f.explanation ?? "",
      }));
      const assistant = parsed.summary || parsed.draft || "I could not produce a summary this time.";

      await ctx.runMutation(internal.agent._finalize, {
        runId, orgId,
        status: approvals.length > 0 ? "needs_approval" : "completed",
        summary: parsed.summary ?? assistant.slice(0, 280),
        assistant,
        source: ai.source,
        modelName: ai.model,
        autonomy: policy.autonomy,
        findings,
        approvals,
      });
    } catch (err) {
      await ctx.runMutation(internal.agent._finalize, {
        runId, orgId, status: "failed",
        error: err instanceof Error ? err.message : "agent run failed",
      });
    }
  },
});

export const _policyFor = internalQuery({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    const row = await ctx.db.query("agentPolicies").withIndex("by_org", (q) => q.eq("orgId", orgId)).first();
    return {
      enabled: row?.enabled ?? DEFAULT_POLICY.enabled,
      defaultTone: row?.defaultTone ?? DEFAULT_POLICY.defaultTone,
      customToneInstructions: row?.customToneInstructions,
      autonomy: effectiveAutonomy(row?.autonomy),
      digestEnabled: row?.digestEnabled ?? DEFAULT_POLICY.digestEnabled,
    };
  },
});


/** Money-bearing approvals are hidden from listApprovals without
 *  invoices.read; refuse decide-by-id the same way so a manager with
 *  money off cannot approve a hidden create_invoice they already have
 *  an id for. */
function assertCanDecideApproval(
  sight: { money: boolean },
  ap: { actionType?: string; title?: string; explanation?: string; proposedPayload?: unknown },
  editedPayload?: unknown,
) {
  const row = editedPayload !== undefined ? { ...ap, proposedPayload: editedPayload } : ap;
  if (!sight.money && isMoneyApproval(row)) {
    throw new AccessError("CAPABILITY_DENIED", "invoices.read required to act on a money approval");
  }
}

// ── Approvals: approve / reject / execute ───────────────────────────────

export const approveRequest = mutation({
  args: { id: v.id("agentApprovals"), editedPayload: v.optional(v.any()) },
  handler: async (ctx, { id, editedPayload }) => {
    const orgId = await currentOrg(ctx);
    const viewer = await requireCapability(ctx, "ops.action.approve", { orgId });
    const ap = await ctx.db.get(id);
    if (!ap || ap.orgId !== orgId) throw new ConvexError("Not found");
    if (ap.status !== "pending") throw new ConvexError(`Already ${ap.status}`);
    assertCanDecideApproval(await currentMoneySight(ctx), ap, editedPayload);
    await ctx.db.patch(id, {
      status: "approved",
      decidedBy: "clerkUserId" in viewer ? viewer.clerkUserId : await currentActor(ctx),
      decidedAt: Date.now(),
      ...(editedPayload !== undefined ? { proposedPayload: editedPayload } : {}),
    });
    await ctx.db.insert("agentAuditLogs", { orgId, runId: ap.runId, event: "approval.approved", detail: ap.title, at: Date.now() });
    await ctx.scheduler.runAfter(0, internal.agent.executeApproval, { id });
  },
});

export const rejectRequest = mutation({
  args: { id: v.id("agentApprovals") },
  handler: async (ctx, { id }) => {
    const orgId = await currentOrg(ctx);
    const viewer = await requireCapability(ctx, "ops.action.approve", { orgId });
    const ap = await ctx.db.get(id);
    if (!ap || ap.orgId !== orgId) throw new ConvexError("Not found");
    assertCanDecideApproval(await currentMoneySight(ctx), ap);
    await ctx.db.patch(id, {
      status: "rejected",
      decidedBy: "clerkUserId" in viewer ? viewer.clerkUserId : undefined,
      decidedAt: Date.now(),
    });
    await ctx.db.insert("agentAuditLogs", { orgId, runId: ap.runId, event: "approval.rejected", detail: ap.title, at: Date.now() });
  },
});

export const dismissInsight = mutation({
  args: { id: v.id("agentInsights") },
  handler: async (ctx, { id }) => {
    const orgId = await currentOrg(ctx);
    await requireCapability(ctx, "insights.read", { orgId });
    const ins = await ctx.db.get(id);
    if (!ins || ins.orgId !== orgId) throw new ConvexError("Not found");
    await ctx.db.patch(id, { status: "dismissed" });
  },
});

/** Execute an approved action via the existing send paths. Idempotent-ish:
 *  only runs on a still-"approved" row. */
export const executeApproval = internalAction({
  args: { id: v.id("agentApprovals") },
  handler: async (ctx, { id }) => {
    // Claim the row in one mutation so a second call (retry, double click,
    // duplicate schedule) finds it already claimed and sends nothing.
    const ap = await ctx.runMutation(internal.agent._claimForExec, { id });
    if (!ap) return;
    let ok = false;
    let result = "";
    try {
      const p = (ap.proposedPayload ?? {}) as { to?: string; subject?: string; body?: string };
      if (ap.actionType === "send_email" && p.to) {
        const status = await sendEmail({ to: p.to, subject: p.subject ?? "A note from the studio", html: `<div>${escapeHtml(p.body ?? "").replace(/\n/g, "<br/>")}</div>` });
        ok = status !== "failed"; result = `email ${status}`;
      } else if (ap.actionType === "send_sms" && p.to) {
        // STOP is final: never text a number that opted out, even on approval.
        const phone = normalizePhone(p.to);
        if (phone && (await ctx.runQuery(internal.sms._isOptedOut, { phone }))) {
          ok = false; result = "sms skipped: recipient replied STOP";
        } else {
          const status = await sendSms({ to: p.to, body: p.body ?? "" });
          ok = status !== "failed"; result = `sms ${status}`;
        }
      } else if (ap.actionType === "enable_automation") {
        const created = await ctx.runMutation(internal.agentAutomations._fromApproval, { orgId: ap.orgId, payload: ap.proposedPayload });
        ok = created; result = created ? "automation created" : "automation payload missing a prompt";
      } else if (ap.actionType === "send_email" || ap.actionType === "send_sms") {
        // A send with nobody to send to: nothing went out, so it is recorded
        // as failed, never as approved.
        ok = false; result = "not sent: no recipient";
      } else {
        // No executor for this type (lib/agentActions.ts). Record the approval
        // and what is still to be done; never mark it executed, because nothing
        // was created.
        const step = manualStepFor(ap.actionType);
        await ctx.runMutation(internal.agent._markNotDone, { id, result: step ? `Approved, not done by Pulse. ${step}` : "Approved, not done by Pulse." });
        return;
      }
    } catch (err) {
      ok = false; result = err instanceof Error ? err.message : "execution error";
    }
    await ctx.runMutation(internal.agent._markExecuted, { id, ok, result });
  },
});

export const _approvalForExec = internalQuery({
  args: { id: v.id("agentApprovals") },
  handler: async (ctx, { id }) => await ctx.db.get(id),
});

/** Returns the approval only to the first caller that finds it approved and
 *  not yet being carried out. Mutations are serialized, so exactly one wins. */
export const _claimForExec = internalMutation({
  args: { id: v.id("agentApprovals") },
  handler: async (ctx, { id }) => {
    const ap = await ctx.db.get(id);
    if (!ap || ap.status !== "approved" || ap.executingAt !== undefined) return null;
    await ctx.db.patch(id, { executingAt: Date.now() });
    return ap;
  },
});

export const _markNotDone = internalMutation({
  args: { id: v.id("agentApprovals"), result: v.string() },
  handler: async (ctx, { id, result }) => {
    const ap = await ctx.db.get(id);
    if (!ap) return;
    // Status stays "approved": the person said yes, nothing was carried out.
    await ctx.db.patch(id, { result });
    await ctx.db.insert("agentAuditLogs", { orgId: ap.orgId, runId: ap.runId, event: "approval.not_executed", detail: result, at: Date.now() });
  },
});

export const _markExecuted = internalMutation({
  args: { id: v.id("agentApprovals"), ok: v.boolean(), result: v.string() },
  handler: async (ctx, { id, ok, result }) => {
    const ap = await ctx.db.get(id);
    if (!ap) return;
    await ctx.db.patch(id, { status: ok ? "executed" : "failed", executedAt: Date.now(), result });
    await ctx.db.insert("agentAuditLogs", { orgId: ap.orgId, runId: ap.runId, event: ok ? "approval.executed" : "approval.failed", detail: result, at: Date.now() });
    if (ok) {
      const p = period();
      const usage = await ctx.db.query("agentUsage").withIndex("by_org_period", (q) => q.eq("orgId", ap.orgId).eq("period", p)).first();
      if (usage) await ctx.db.patch(usage._id, { sends: usage.sends + 1, updatedAt: Date.now() });
    }
  },
});

// ── AI draft delivery: send-time merge-token substitution + send ────────
/*
   Privacy design (see SECURITY-COMPLIANCE.md "merge token"): the model never
   receives the real client name - prompts in aiActions.ts instruct it to emit
   {{user_FirstName}} (and sometimes {{room_name}}) verbatim. Those tokens are
   substituted HERE, at send time, outside the model, with values read from the
   org's own records. This runs AFTER the creation-time verifier gate
   (lib/aiVerify.ts, which rejects enrichment drafts still carrying {{...}}
   placeholders); artifact emailDrafts intentionally carry the token until the
   moment of send, and anything left unmerged is refused rather than sent.
*/

/** Every merge token the aiActions.ts prompts can emit, with its fallback when
 *  the org has no value on file (e.g. artist record erased or unmatched). */
export const MERGE_TOKENS = [
  { token: "user_FirstName", fallback: "there" },
  { token: "room_name", fallback: "the studio" },
] as const;

export type MergeValues = { firstName?: string | null; roomName?: string | null };

/** Substitute all supported merge tokens with real values (or safe fallbacks)
 *  and strip em dashes. Pure - unit-tested in aiDeliverability.test.ts. */
export function applyMergeTokens(text: string, values: MergeValues): string {
  const byToken: Record<string, string | undefined> = {
    user_FirstName: values.firstName?.trim() || undefined,
    room_name: values.roomName?.trim() || undefined,
  };
  let out = text;
  for (const { token, fallback } of MERGE_TOKENS) {
    const re = new RegExp(`\\{\\{\\s*${token}\\s*\\}\\}`, "gi");
    out = out.replace(re, byToken[token] ?? fallback);
  }
  return stripEmDashes(out);
}

/** True when a body still carries any {{...}} token after merging - the same
 *  placeholder shape lib/aiVerify.ts rejects. Never send such a body. */
export function hasUnmergedTokens(text: string): boolean {
  return /\{\{[^}]*\}\}/.test(text);
}

/** Resolve everything needed to merge + send one artifact's email draft:
 *  the client (via the linked session, else an org-scoped email match),
 *  the room name, and the org's client-email channel config. */
async function resolveDraftSend(ctx: QueryCtx, orgId: string, a: Doc<"aiArtifacts">) {
  if (!a.emailDraft) return null;
  const session = a.sessionId ? await ctx.db.get(a.sessionId) : null;
  let artist = session?.artistId ? await ctx.db.get(session.artistId) : null;
  if (artist && artist.orgId !== orgId) artist = null;
  if (!artist && a.emailDraft.to) {
    const to = a.emailDraft.to.toLowerCase();
    const all = await ctx.db.query("artists").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    artist = all.find((x) => sameEmail(x.email, to)) ?? null;
  }
  const roomId = a.roomId ?? session?.roomId;
  const room = roomId ? await ctx.db.get(roomId) : null;
  const org = await ctx.db.query("orgs").withIndex("by_org", (q) => q.eq("orgId", orgId)).first();
  return {
    artistId: artist?._id ?? null,
    firstName: artist?.name?.trim().split(/\s+/)[0] ?? null,
    roomName: room && room.orgId === orgId ? room.name : null,
    to: artist?.email ?? a.emailDraft.to ?? null,
    subject: a.emailDraft.subject,
    body: a.emailDraft.body,
    studioName: org?.name ?? "Studio",
    provider: org?.emailProvider ?? ("internal" as const),
    googleRefreshToken: org?.googleRefreshToken ?? null,
    googleEmail: org?.googleEmail ?? null,
  };
}

/** Merged (token-substituted) view of an artifact's email draft, for the UI:
 *  the mailto fallback and the preview must never show a raw {{token}}. */
export const mergedDraftEmail = query({
  args: { artifactId: v.id("aiArtifacts") },
  handler: async (ctx, { artifactId }) => {
    const orgId = await currentOrg(ctx);
    const a = await ctx.db.get(artifactId);
    if (!a || a.orgId !== orgId || !a.emailDraft) return null;
    const c = await resolveDraftSend(ctx, orgId, a);
    if (!c) return null;
    const values = { firstName: c.firstName, roomName: c.roomName };
    let body = applyMergeTokens(c.body, values);
    let subject = applyMergeTokens(c.subject, values);
    let to = c.to;
    // A walk-in's address is not shown to a caller without visitors.read,
    // and neither is an email or phone quoted in the draft (#221 M2).
    const caps = await callerCapabilities(ctx);
    if (!canSeeWalkInContacts(caps)) {
      const walkIns = await walkInArtistsOf(ctx, orgId);
      const artist = c.artistId ? await ctx.db.get(c.artistId) : null;
      if (walkInContactsHidden(artist, caps) || walkInForRecipient(walkIns, to) !== null) to = null;
      for (const w of walkIns) {
        body = scrubWalkInText(body, w);
        subject = scrubWalkInText(subject, w);
      }
    }
    return {
      to,
      subject,
      body,
      canSend: Boolean(c.artistId && to) && !hasUnmergedTokens(body) && !hasUnmergedTokens(subject),
    };
  },
});

/** Internal - full send context for one artifact draft (gated: same
 *  artists.edit capability as clientEmail.sendToClient). */
export const _draftSendContext = internalQuery({
  args: { artifactId: v.id("aiArtifacts") },
  handler: async (ctx, { artifactId }) => {
    const orgId = await currentOrg(ctx);
    await requireCapability(ctx, "artists.edit", { orgId });
    const a = await ctx.db.get(artifactId);
    if (!a || a.orgId !== orgId) return null;
    return await resolveDraftSend(ctx, orgId, a);
  },
});

/** One-tap send for an AI artifact email draft. Substitutes merge tokens at
 *  send time, then routes through the same client-email infrastructure as
 *  clientEmail.sendToClient (Gmail when connected, else the internal Resend
 *  channel), with the escapeHtml body treatment the approved-agent-email path
 *  uses. Logs to the client's Messages thread + Timeline via
 *  clientEmail._logMessage. */
export const sendArtifactDraft = action({
  args: { artifactId: v.id("aiArtifacts") },
  handler: async (ctx, { artifactId }): Promise<{ ok: boolean; channel: string }> => {
    const c = await ctx.runQuery(internal.agent._draftSendContext, { artifactId });
    if (!c) throw new ConvexError("Draft not found.");
    if (!c.artistId) throw new ConvexError("Could not match this draft to a client record.");
    if (!c.to) throw new ConvexError("This client has no email on file.");

    const values = { firstName: c.firstName, roomName: c.roomName };
    const body = applyMergeTokens(c.body, values);
    const subject = applyMergeTokens(c.subject, values);
    // Belt-and-suspenders, consistent with lib/aiVerify.ts: a body that still
    // carries any placeholder never leaves the building.
    if (hasUnmergedTokens(body) || hasUnmergedTokens(subject)) {
      throw new ConvexError("Draft still contains unfilled merge tokens - edit it before sending.");
    }

    const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.6;color:#111">${escapeHtml(body)
      .split("\n")
      .map((l) => l.trim())
      .join("<br/>")}</div>`;

    let channel: "google" | "internal";
    let status: "sent" | "failed" | "simulated";
    if (c.provider === "google" && c.googleRefreshToken && googleConfigured()) {
      channel = "google";
      try {
        await gmailSend(c.googleRefreshToken, { from: c.googleEmail ?? undefined, to: c.to, subject, html });
        status = "sent";
      } catch (err) {
        console.error("[agent] Gmail send failed", err);
        status = "failed";
      }
    } else {
      channel = "internal";
      status = await sendEmail({
        to: c.to,
        subject,
        html,
        from: `${c.studioName} via Pulse <support@studiopulse.tech>`,
      });
    }

    const identity = await ctx.auth.getUserIdentity();
    await ctx.runMutation(internal.clientEmail._logMessage, {
      artistId: c.artistId, subject, body, channel, status, sentBy: identity?.subject,
    });
    if (status !== "failed") {
      await ctx.runMutation(api.aiArtifacts.setStatus, { id: artifactId, status: "acknowledged" });
    }
    return { ok: status !== "failed", channel };
  },
});

// ── Memory (per-org, explicit, editable) ────────────────────────────────

const MEMORY_TYPE = v.union(
  v.literal("studio_profile"), v.literal("tone_preferences"), v.literal("business_rules"),
  v.literal("client_patterns"), v.literal("risk_notes"), v.literal("automation_history"),
);

export const listMemories = query({
  args: {},
  handler: async (ctx) => {
    const orgId = await currentOrg(ctx);
    return await ctx.db
      .query("agentMemories")
      .withIndex("by_org", (q) => q.eq("orgId", orgId))
      .order("desc")
      .take(50);
  },
});

export const addMemory = mutation({
  args: { memoryType: MEMORY_TYPE, summary: v.string() },
  handler: async (ctx, { memoryType, summary }) => {
    // "It remembers" is Growth, not the Max autonomy switch.
    const viewer = await requireCapability(ctx, "ops.autonomy.manage", { entitlement: "agent" });
    const orgId = ("orgId" in viewer && viewer.orgId) ? viewer.orgId : await currentOrg(ctx);
    const body = summary.trim();
    if (!body) throw new ConvexError("Memory cannot be empty.");
    const now = Date.now();
    const id = await ctx.db.insert("agentMemories", {
      orgId, memoryType, summary: body, confidence: 1, source: "user", status: "active", createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("agentAuditLogs", { orgId, event: "memory.added", detail: memoryType, at: now });
    return id;
  },
});

export const deleteMemory = mutation({
  args: { id: v.id("agentMemories") },
  handler: async (ctx, { id }) => {
    const orgId = await currentOrg(ctx);
    await requireCapability(ctx, "ops.autonomy.manage", { orgId, entitlement: "agent" });
    const m = await ctx.db.get(id);
    if (!m || m.orgId !== orgId) throw new ConvexError("Not found");
    await ctx.db.delete(id);
    await ctx.db.insert("agentAuditLogs", { orgId, event: "memory.deleted", at: Date.now() });
  },
});

// ── Daily brief (scheduled, policy-gated) ───────────────────────────────

const DIGEST_PROMPT =
  "Produce today's studio brief. Cover: today's and tomorrow's sessions and any prep risks, overdue invoices worth chasing, stale leads to follow up, and the single most important action to take today. Keep it short and skimmable.";

/** Start a digest run for one org if it's enabled, the org-local hour matches
 *  the policy's digestHourLocal, and the last digest is >20h old (one per day).
 *  The schedule decision itself is the pure isDigestDue() in
 *  lib/digestSchedule.ts; the hour is read in the studio's own time zone
 *  when one is on file, else against UTC. Returns the runId to kick, or null. */
export const _maybeStartDigest = internalMutation({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }): Promise<Id<"agentRuns"> | null> => {
    const policy = await ctx.db.query("agentPolicies").withIndex("by_org", (q) => q.eq("orgId", orgId)).first();
    const enabled = policy?.enabled ?? DEFAULT_POLICY.enabled;
    const digestEnabled = policy?.digestEnabled ?? DEFAULT_POLICY.digestEnabled;
    if (!enabled || !digestEnabled) return null;
    // Every plan includes the daily summary (Core); an operator can still
    // switch the module off for one studio.
    if (!(await orgHasFeature(ctx, orgId, "dailySummary"))) return null;
    const now = Date.now();
    // The hour the owner picked is a studio-local hour: read it in the
    // studio's time zone (set in Workspace, or from a staff phone). A studio
    // with no zone on file keeps the old UTC reading rather than a guess.
    const org = await ctx.db.query("orgs").withIndex("by_org", (q) => q.eq("orgId", orgId)).first();
    const due = isDigestDue({
      now,
      digestHourLocal: policy?.digestHourLocal ?? DEFAULT_POLICY.digestHourLocal,
      lastDigestAt: policy?.lastDigestAt,
      utcOffsetMinutes: org?.timezone && isValidTimezone(org.timezone) ? utcOffsetMinutes(now, org.timezone) : 0,
    });
    if (!due) return null;

    const runId = await ctx.db.insert("agentRuns", {
      orgId, initiatedBy: "system", runType: "daily_digest", status: "queued", prompt: DIGEST_PROMPT,
    });
    if (policy) await ctx.db.patch(policy._id, { lastDigestAt: now });
    else await ctx.db.insert("agentPolicies", { orgId, ...DEFAULT_POLICY, lastDigestAt: now, updatedAt: now });
    await ctx.db.insert("agentAuditLogs", { orgId, runId, event: "run.created", detail: "daily digest", at: now });
    return runId;
  },
});

/** Cron-driven: generate the daily brief for every active org that's due.
 *  Scheduled from automation.tick so it rides the existing 15-min cadence. */
export const sweepDigests = internalAction({
  args: {},
  handler: async (ctx) => {
    const orgIds: string[] = await ctx.runQuery(internal.orgs.listActiveOrgIds, {});
    for (const orgId of orgIds) {
      const runId = await ctx.runMutation(internal.agent._maybeStartDigest, { orgId });
      if (runId) {
        await ctx.runAction(internal.agent.runAgentLLM, { runId, orgId, prompt: DIGEST_PROMPT, runType: "daily_digest" });
      }
    }
  },
});

// ── Helpers ─────────────────────────────────────────────────────────────

type ParsedAction = { title?: string; actionType?: string; riskLevel?: string; approvalRequired?: boolean; explanation?: string; proposedPayload?: unknown };
type Parsed = {
  summary?: string;
  draft?: string;
  findings?: { title?: string; severity?: string; explanation?: string }[];
  recommendedActions?: ParsedAction[];
};

/** Whole-dollar money for human-facing copy. Never cents. */
function usd(cents?: number): string {
  return `$${Math.round((cents ?? 0) / 100).toLocaleString("en-US")}`;
}

/** The two weakest health components, as a readable phrase. */
function weakestAreas(components: { label: string; score: number }[]): string {
  const sorted = [...components].sort((a, b) => a.score - b.score).slice(0, 2);
  return sorted.map((c) => c.label.toLowerCase()).join(" and ") || "none";
}

/** A missing or unknown risk is medium: it never auto-sends. */
export function normalizeRisk(r?: string): "low" | "medium" | "high" | "critical" {
  return r === "low" || r === "high" || r === "critical" ? r : "medium";
}
function normalizeSeverity(s?: string): "info" | "opportunity" | "warning" | "critical" {
  return s === "opportunity" || s === "warning" || s === "critical" ? s : "info";
}
