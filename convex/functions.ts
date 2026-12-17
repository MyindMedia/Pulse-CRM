/* Mutation constructors that keep the native-client change feed honest.
 *
 * Every mutation in this codebase must be defined with the `mutation` and
 * `internalMutation` exported here rather than the raw ones from
 * `_generated/server`. The wrapper swaps `ctx.db` for a writer that fires
 * triggers, and the trigger below appends to `changeLog` on every insert,
 * update and delete of a mirrored table.
 *
 * This is why Pulse can serve a delta feed at all. The alternative was stamping
 * `updatedAt` across 1,618 `ctx.db` call sites in 90 tables that mostly do not
 * have the field.
 *
 * KNOWN GAP, on purpose: triggers do not fire for rows edited in the Convex
 * dashboard or written by `npx convex import`. Such a row will not reach a
 * client until something changes it through a mutation. If that ever matters,
 * the fix is a reconciling sweep, not a trigger.
 */
import {
  mutation as rawMutation,
  internalMutation as rawInternalMutation,
  query as rawQuery,
  action as rawAction,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { QueryCtx, MutationCtx, ActionCtx } from "./_generated/server";
import { boundaryWalkInContacts, scrubPublicResult, deepScrub } from "./lib/visitorContacts";
import { internalQuery } from "./_generated/server";
import type { DataModel } from "./_generated/dataModel";
import { ConvexError } from "convex/values";
import { Triggers } from "convex-helpers/server/triggers";
import {
  customCtx,
  customMutation,
} from "convex-helpers/server/customFunctions";
import { MIRRORED_TABLES } from "./lib/mirroredTables";
import { AUDITED_TABLES, auditEntry } from "./lib/changeAudit";
import { provisionOnOrgInsert } from "./lib/orgBucketTrigger";
import {
  syncSessionToGoogle,
  syncRoomBlockToGoogle,
  syncMemberCalendars,
  memberWorkForSession,
  memberWorkForShift,
} from "./lib/googleCalendarTrigger";

const triggers = new Triggers<DataModel>();

for (const table of MIRRORED_TABLES) {
  triggers.register(table, async (ctx, change) => {
    // On a delete the new document is gone, so the org comes off the old one.
    const doc = change.newDoc ?? change.oldDoc;
    const orgId = (doc as { orgId?: string } | null)?.orgId;
    // A row with no org cannot be routed to a studio's mirror. Skipping it is
    // correct: the client is never entitled to it in the first place.
    if (!orgId) return;

    // innerDb, not db: writing through the wrapped writer would re-enter the
    // trigger machinery for a table nobody mirrors.
    await ctx.innerDb.insert("changeLog", {
      orgId,
      tableName: table,
      docId: change.id,
      op: change.operation === "update" ? "update" : change.operation,
      ts: Date.now(),
    });
  });
}

/* The change log owners and managers read (lib/changeAudit.ts). A second
   trigger on the same writes, recording who made each change and what it
   touched. Signed-in writes only: scheduled jobs are not people. */
for (const table of AUDITED_TABLES as Extract<keyof DataModel, string>[]) {
  triggers.register(table, async (ctx, change) => {
    const entry = await auditEntry(ctx, table, change as never);
    if (entry) await ctx.innerDb.insert("changeAudit", entry);
  });
}

/* Every new studio gets its own R2 buckets (lib/orgBucketTrigger.ts). */
triggers.register("orgs", async (ctx, change) => {
  await provisionOnOrgInsert(ctx as never, change as never);
});

/* Every change to a booking reaches the studio's Google calendar
   (lib/googleCalendarTrigger.ts). */
triggers.register("sessions", async (ctx, change) => {
  await syncSessionToGoogle(ctx as never, change as never);
  // The engineer's own calendar, when they connected one.
  await syncMemberCalendars(ctx as never, memberWorkForSession(change as never), {
    kind: "session",
    id: (change as unknown as { id: never }).id,
  });
});

/* Room blocks reach the studio calendar as busy events, and hand-made shifts
   reach the member's own calendar. */
triggers.register("roomBlocks", async (ctx, change) => {
  await syncRoomBlockToGoogle(ctx as never, change as never);
});
triggers.register("shifts", async (ctx, change) => {
  await syncMemberCalendars(ctx as never, memberWorkForShift(change as never), {
    kind: "shift",
    id: (change as unknown as { id: never }).id,
  });
});

/* Refusals say why, in production too.
 *
 * A production deployment hides the text of a plain thrown Error from every
 * client and sends "Server Error" in its place, and most refusals in this
 * codebase are plain Errors written for people ("This booking is already paid
 * in full."). The phone filed "Server Error" as the reason a write was refused,
 * which reads like a blip and invited retries that could never work. A
 * ConvexError's data does reach the client, so a plain Error thrown by a
 * handler leaves as one, with the same words. Anything already a ConvexError
 * (AccessError and its codes, plan limits) passes through untouched, and so do
 * TypeError and the like: those are bugs, not refusals, and stay in the logs.
 * Actions are not covered here; they are not queued by the apps. */
function sayWhy<T>(definition: T): T {
  const wrap =
    (handler: (...args: never[]) => unknown) =>
    async (...args: never[]) => {
      try {
        return await handler(...args);
      } catch (err) {
        if (err instanceof Error && !(err instanceof ConvexError) && err.constructor === Error) {
          throw new ConvexError(err.message);
        }
        throw err;
      }
    };
  if (typeof definition === "function") return wrap(definition as never) as T;
  const d = definition as { handler: (...args: never[]) => unknown };
  return { ...d, handler: wrap(d.handler) } as T;
}

const triggeredMutation = customMutation(rawMutation, customCtx(triggers.wrapDB));
const triggeredInternalMutation = customMutation(rawInternalMutation, customCtx(triggers.wrapDB));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const triggered = ((definition: any) => triggeredMutation(sayWhy(definition))) as typeof triggeredMutation;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const mutation = ((definition: any) => scrubbed(definition, triggered)) as typeof triggeredMutation;
export const internalMutation = ((definition: any) => // eslint-disable-line @typescript-eslint/no-explicit-any
  triggeredInternalMutation(sayWhy(definition))) as typeof triggeredInternalMutation;

/* Walk-in contacts leave every public return value (#221).
 *
 * Public queries, mutations and actions are defined with the `query`,
 * `mutation` and `action` exported here, so the scrub runs once at the
 * boundary instead of in each handler. For a signed-in studio caller without
 * visitors.read, every string in the result is scrubbed against the
 * studio's walk-in emails and phones (lib/visitorContacts.ts,
 * scrubPublicResult). Internal functions are not wrapped: they feed server
 * code such as email sending, which needs the real contacts. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function scrubbed<T>(definition: T, register: (d: any) => any): any {
  const wrap =
    (handler: (ctx: QueryCtx | MutationCtx, ...args: never[]) => unknown) =>
    async (ctx: QueryCtx | MutationCtx, ...args: never[]) => {
      try {
        return await scrubPublicResult(ctx, await handler(ctx, ...args));
      } catch (err) {
        throw await scrubThrown(ctx, err);
      }
    };
  if (typeof definition === "function") return register(wrap(definition as never));
  const d = definition as { handler: (ctx: QueryCtx | MutationCtx, ...args: never[]) => unknown };
  return register({ ...d, handler: wrap(d.handler) });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const query = ((definition: any) => scrubbed(definition, rawQuery)) as typeof rawQuery;

/** Internal query: the calling public action's walk-in contact set, or null
 *  when that caller may see walk-in contacts. Actions have no db, so the
 *  action wrapper asks this. */
export const walkInContactsForAction = internalQuery(async (ctx) => boundaryWalkInContacts(ctx));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function scrubbedAction(definition: any): any {
  const wrap =
    (handler: (ctx: ActionCtx, ...args: never[]) => unknown) =>
    async (ctx: ActionCtx, ...args: never[]) => {
      let result: unknown;
      try {
        result = await handler(ctx, ...args);
      } catch (err) {
        throw await scrubThrownAction(ctx, err);
      }
      if (result === null || result === undefined) return result;
      const identity = await ctx.auth.getUserIdentity();
      if (!identity) return result;
      const set = await ctx.runQuery(internal.functions.walkInContactsForAction, {});
      if (!set) return result;
      return deepScrub(result, set);
    };
  if (typeof definition === "function") return rawAction(wrap(definition) as never);
  return rawAction({ ...definition, handler: wrap(definition.handler) } as never);
}
/** Thrown errors skip the return-value scrub, and clash or duplicate
 *  refusals can quote stored text (#221, QA re-check of 73fd84c7). For a
 *  caller without visitors.read, scrub the message of an Error and every
 *  string in a ConvexError's data, then rethrow the same kind of error. */
async function scrubErrorWith(err: unknown, scrub: (v: unknown) => unknown): Promise<unknown> {
  if (err instanceof ConvexError) {
    const data = scrub(err.data);
    if (data === err.data) return err;
    const next = new ConvexError(data as never);
    next.stack = err.stack;
    return next;
  }
  if (err instanceof Error && typeof err.message === "string") {
    const message = scrub(err.message) as string;
    if (message !== err.message) {
      err.message = message;
    }
  }
  return err;
}

async function scrubThrown(ctx: QueryCtx | MutationCtx, err: unknown): Promise<unknown> {
  if (!(err instanceof Error)) return err;
  const set = await boundaryWalkInContacts(ctx).catch(() => null);
  if (!set) return err;
  return scrubErrorWith(err, (v) => deepScrub(v, set));
}

async function scrubThrownAction(ctx: ActionCtx, err: unknown): Promise<unknown> {
  if (!(err instanceof Error)) return err;
  const identity = await ctx.auth.getUserIdentity().catch(() => null);
  if (!identity) return err;
  const set = await ctx.runQuery(internal.functions.walkInContactsForAction, {}).catch(() => null);
  if (!set) return err;
  return scrubErrorWith(err, (v) => deepScrub(v, set));
}

export const action = scrubbedAction as typeof rawAction;
