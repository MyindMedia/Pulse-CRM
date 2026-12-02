import { QueryCtx, MutationCtx } from "../_generated/server";
import { resolveViewer, requireCapability, type ResolveOptions } from "./access";
import type { Capability } from "./accessTypes";
import type { CapabilityKey } from "./pricing";
import { moneySight, type MoneySight } from "./money";

/* The seeded workspace used whenever Clerk auth is not configured. */
export const DEMO_ORG = "pulse-demo";

type Ctx = QueryCtx | MutationCtx;

/**
 * Resolve the caller's org but ONLY after confirming they hold `capability`.
 * Use for capability-gated reads (financials, exec analytics) so a studio
 * member without the role can't pull the data by calling the query directly.
 * Throws AccessError when the role lacks the capability.
 */
export async function currentOrgWithCapability(
  ctx: Ctx,
  capability: Capability,
  requestedOrgId?: string,
  opts?: { entitlement?: CapabilityKey | null } & ResolveOptions,
): Promise<string> {
  const resource =
    requestedOrgId || opts?.entitlement !== undefined
      ? {
          ...(requestedOrgId ? { orgId: requestedOrgId } : {}),
          ...(opts?.entitlement !== undefined ? { entitlement: opts.entitlement } : {}),
        }
      : undefined;
  const viewer = await requireCapability(ctx, capability, resource, { allowLocked: opts?.allowLocked });
  return requestedOrgId ?? viewer.orgId ?? DEMO_ORG;
}

/**
 * Resolve the caller's organization. Backed by the Access Engine -
 * agency, studio, and guest viewers all expose an `orgId`. orgId is
 * never trusted from client arguments; always derived here.
 */
export async function currentOrg(ctx: Ctx, opts?: ResolveOptions): Promise<string> {
  const viewer = await resolveViewer(ctx, opts);
  // Agency viewers expose orgId only when they've "entered" a sub-account
  // (their per-user agency selection). Fall back to DEMO_ORG so reads from the
  // agency console land somewhere sane.
  return viewer.orgId ?? DEMO_ORG;
}

/** A human label for the caller - used for activity/comment attribution. */
export async function currentActor(ctx: Ctx): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  return identity?.name ?? identity?.email ?? "Studio";
}

/** Throw unless a fetched document belongs to the caller's org. */
export function assertOrg<T extends { orgId: string } | null>(
  doc: T,
  orgId: string,
): asserts doc is NonNullable<T> {
  if (!doc || doc.orgId !== orgId) throw new Error("Not found");
}

/** What money this caller may see (lib/money.ts). One resolve, for a read that
 *  returns rows carrying rates, values or pay and must strip them for the floor. */
export async function currentMoneySight(ctx: Ctx, opts?: ResolveOptions): Promise<MoneySight> {
  const viewer = await resolveViewer(ctx, opts);
  return moneySight(viewer.capabilities as ReadonlySet<string>);
}
