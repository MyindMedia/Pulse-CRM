import type { QueryCtx, MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { resolveViewer } from "./access";

/* Walk-in visitor contacts on the Clients roster.
 *
 * Check-in upserts a guest into `artists` with source "visitor_qr"
 * (convex/visitors.ts recordVisit). The owner decision (H210-R2-04, and
 * Lawrence on 2026-12-01) keeps those contacts — name, email and phone —
 * away from interns, who lack `visitors.read`.
 *
 * The predicate is the first-touch source, not the "Visitor" tag: a real
 * client who later checks in keeps their original source and stays
 * visible, with their contacts. A walk-in-created lead stays hidden
 * from interns even if they later book a session.
 *
 * Callers without the capability do not see those rows at all (list,
 * roster, counts, search, get, and the device mirror). Hiding the row
 * is cleaner than masking fields: a Clients row with no name is
 * confusing, and a placeholder name would still reveal that a walk-in
 * exists. Direct get() returns null, same as a missing contact.
 * Activity-feed check-in names are left alone (still an open owner call).
 */

export const WALK_IN_SOURCE = "visitor_qr";

export function isWalkInClient(doc: { source?: string | null }): boolean {
  return doc.source === WALK_IN_SOURCE;
}

export function canSeeWalkInContacts(capabilities: ReadonlySet<string>): boolean {
  return capabilities.has("visitors.read");
}

/** Drop walk-in rows when the caller may not see their contacts. */
export function excludeWalkInContacts<T extends { source?: string | null }>(
  rows: T[],
  capabilities: ReadonlySet<string>,
): T[] {
  if (canSeeWalkInContacts(capabilities)) return rows;
  return rows.filter((row) => !isWalkInClient(row));
}

/* ── Everywhere else (Lawrence, 2026-12-16, QA #221 M2) ──
 *
 * Walk-in email and phone must not reach a caller without `visitors.read`
 * on any server path, not only Clients. On sessions, projects, songs and
 * Messages the walk-in's NAME stays visible (a name is not a contact
 * detail there); only email and phone leave. A path that exists to hand
 * over the contact record itself (dataRights.exportArtist) returns null.
 *
 * Free text can repeat a contact: a walk-in texts "call me 555-0142", a
 * reminder log stores the recipient. `scrubWalkInText` replaces the
 * walk-in's own email and phone (in common written forms) in that text. */

type ContactLike = {
  source?: string | null;
  email?: string | null;
  phone?: string | null;
} | null | undefined;

/** True when this artist is a walk-in and the caller may not see walk-in contacts. */
export function walkInContactsHidden(artist: ContactLike, capabilities: ReadonlySet<string>): boolean {
  return !!artist && isWalkInClient(artist) && !canSeeWalkInContacts(capabilities);
}

/** A copy of an artist document without email, phone or the contact-on-file
 *  stamp (which repeats both). Same object when nothing is there to strip. */
export function stripArtistContacts<T extends object>(artist: T): T {
  const out: Record<string, unknown> = { ...(artist as Record<string, unknown>) };
  delete out.email;
  delete out.phone;
  delete out.contactOnFile;
  return out as T;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Separators people put between the digits of a phone number. */
const PHONE_SEP = "[\\s.\\-\\u2013\\u2014()]*";

/** A pattern that matches a phone number however its digits are grouped:
 *  5550177, 555-0177, 555 0177, 555.0177, (555) 0177, (555)0177, and for a
 *  10-digit number (415) 555-0142, 415.555.0142, +1 415 555 0142 and so on.
 *  Listing fixed forms missed the parenthesised 7-digit form "(555) 0177"
 *  (QA #221 re-check of 7dc1d7f, Low). Null when there are fewer than 7
 *  digits, so a short fragment never matches unrelated numbers. */
export function phonePattern(phone: string | null | undefined): RegExp | null {
  const digits = phone?.replace(/\D/g, "") ?? "";
  if (digits.length < 7) return null;
  const local = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  const body = [...local].join(PHONE_SEP);
  const country = local !== digits || local.length === 10 ? "(?:\\+?1" + PHONE_SEP + ")?" : "";
  // Not inside a longer run of digits (an id, an invoice number).
  // A leading "(" around the first group goes with the number: "(555) 0177".
  return new RegExp("(?<!\\d)" + country + "\\(?" + body + "\\)?" + "(?!\\d)", "g");
}

/** Written forms of a phone number worth matching in free text. */
export function phoneVariants(phone: string | null | undefined): string[] {
  const raw = phone?.trim();
  if (!raw) return [];
  const digits = raw.replace(/\D/g, "");
  const out = new Set<string>([raw]);
  if (digits.length >= 7) {
    out.add(digits);
    const local = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
    if (local.length === 10) {
      const a = local.slice(0, 3), b = local.slice(3, 6), c = local.slice(6);
      for (const form of [`${a}-${b}-${c}`, `${a}.${b}.${c}`, `${a} ${b} ${c}`, `(${a}) ${b}-${c}`, `(${a})${b}-${c}`]) out.add(form);
      if (local !== digits) out.add(`+1 ${a}-${b}-${c}`);
    }
    if (local.length === 7) {
      const a = local.slice(0, 3), b = local.slice(3);
      for (const form of [`${a}-${b}`, `${a}.${b}`, `${a} ${b}`, `(${a}) ${b}`, `(${a})${b}`]) out.add(form);
    }
  }
  // Longest first so "+1 555-014-2..." is replaced before its tail.
  return [...out].filter((v) => v.replace(/\D/g, "").length >= 7).sort((x, y) => y.length - x.length);
}

export const HIDDEN_CONTACT = "[hidden]";

/** Replace the walk-in's email and phone in free text. */
export function scrubWalkInText<T extends string | null | undefined>(text: T, artist: ContactLike): T {
  if (!text || !artist) return text;
  let out: string = text;
  const email = artist.email?.trim();
  if (email && email.length >= 3) out = out.replace(new RegExp(escapeRe(email), "gi"), HIDDEN_CONTACT);
  const raw = artist.phone?.trim();
  if (raw && raw.replace(/\D/g, "").length < 7) out = out.replace(new RegExp(escapeRe(raw), "g"), HIDDEN_CONTACT);
  const pattern = phonePattern(artist.phone);
  if (pattern) out = out.replace(pattern, HIDDEN_CONTACT);
  return out as T;
}

/** A session document without the contact the booking was made with. */
export function stripBookedContact<T extends object>(session: T): T {
  if (!("bookedContact" in (session as Record<string, unknown>))) return session;
  const out: Record<string, unknown> = { ...(session as Record<string, unknown>) };
  delete out.bookedContact;
  return out as T;
}

/** The caller's capabilities, for a read that strips walk-in contacts. */
export async function callerCapabilities(ctx: QueryCtx | MutationCtx): Promise<ReadonlySet<string>> {
  const viewer = await resolveViewer(ctx);
  return viewer.capabilities as ReadonlySet<string>;
}

/** Like callerCapabilities, for a public query (the booking checkout page)
 *  that an unauthenticated visitor may call. Null means "no studio viewer":
 *  that caller is not a studio intern, so the page behaves as before. */
export async function callerCapabilitiesOrNull(ctx: QueryCtx): Promise<ReadonlySet<string> | null> {
  try {
    const viewer = await resolveViewer(ctx);
    return viewer.capabilities as ReadonlySet<string>;
  } catch {
    return null;
  }
}

/** Walk-in artists of one studio, for matching stored recipients and drafts. */
export async function walkInArtistsOf(ctx: QueryCtx, orgId: string): Promise<Doc<"artists">[]> {
  const rows = await ctx.db.query("artists").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
  return rows.filter((a) => isWalkInClient(a));
}

/** The walk-in whose email or phone equals `recipient` (a notification's
 *  stored recipient), if any. */
export function walkInForRecipient(walkIns: Doc<"artists">[], recipient: string | null | undefined): Doc<"artists"> | null {
  const r = recipient?.trim().toLowerCase();
  if (!r) return null;
  const digits = r.replace(/\D/g, "");
  for (const a of walkIns) {
    if (a.email && a.email.trim().toLowerCase() === r) return a;
    const pd = a.phone?.replace(/\D/g, "") ?? "";
    if (digits.length >= 7 && pd.length >= 7 && (pd === digits || pd.slice(-10) === digits.slice(-10))) return a;
  }
  return null;
}

/** AI artifacts carry an email draft whose `to` is the client's address, and
 *  the body can quote the client's email or phone. For a caller without
 *  visitors.read, drop `to` when the draft is for a walk-in and scrub every
 *  walk-in's email and phone from the draft and the artifact body (#221 M2). */
export async function hideWalkInDrafts(
  ctx: QueryCtx,
  orgId: string,
  rows: Doc<"aiArtifacts">[],
): Promise<Doc<"aiArtifacts">[]> {
  if (rows.length === 0) return rows;
  const caps = await callerCapabilities(ctx);
  if (canSeeWalkInContacts(caps)) return rows;
  const walkIns = await walkInArtistsOf(ctx, orgId);
  if (walkIns.length === 0) return rows;
  const ids = new Set(walkIns.map((a) => a._id as string));
  return Promise.all(
    rows.map(async (a) => {
      let linkedWalkIn = false;
      if (a.sessionId) {
        const s = await ctx.db.get(a.sessionId);
        if (s?.artistId && ids.has(s.artistId as string)) linkedWalkIn = true;
      }
      const out: Record<string, unknown> = { ...a };
      if (typeof out.body === "string") {
        let body = out.body;
        for (const w of walkIns) body = scrubWalkInText(body, w);
        out.body = body;
      }
      if (a.emailDraft) {
        const draft = { ...a.emailDraft };
        const toWalkIn = linkedWalkIn || walkInForRecipient(walkIns, draft.to) !== null;
        if (toWalkIn) delete draft.to;
        for (const w of walkIns) {
          draft.subject = scrubWalkInText(draft.subject, w);
          draft.body = scrubWalkInText(draft.body, w);
          if (draft.to) draft.to = scrubWalkInText(draft.to, w);
        }
        out.emailDraft = draft;
      }
      return out as Doc<"aiArtifacts">;
    }),
  );
}

/** Scrub every walk-in's email and phone out of free text, for a caller
 *  without visitors.read. Returns the text unchanged otherwise. */
export async function scrubWalkInsForCaller(
  ctx: QueryCtx,
  orgId: string,
): Promise<(text: string) => string> {
  const caps = await callerCapabilities(ctx);
  if (canSeeWalkInContacts(caps)) return (s) => s;
  const walkIns = await walkInArtistsOf(ctx, orgId);
  return (s) => {
    let out = s;
    for (const w of walkIns) out = scrubWalkInText(out, w);
    return out;
  };
}

/** Deep copy of a JSON-like value with every string scrubbed. */
export function scrubStringsDeep<T>(value: T, scrub: (s: string) => string): T {
  if (typeof value === "string") return scrub(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubStringsDeep(v, scrub)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = scrubStringsDeep(v, scrub);
    return out as T;
  }
  return value;
}

/* ── Free text on a session or its artist (QA #221 re-check of 7dc1d7f) ──
 *
 * Session notes, the staff notes on a booking (sessionNotes), the recall
 * sheet notes, titles, and project or song text can repeat a walk-in's
 * email or phone. For a caller without visitors.read, the walk-in's own
 * email and phone are scrubbed from that text whenever the session's (or
 * song's) artist is a walk-in. Names stay. */

/** Free-text fields on a session document. */
export const SESSION_TEXT_FIELDS = [
  "title",
  "notes",
  "customService",
  "declineReason",
  "gearRequestNote",
] as const;

type DbCtx = QueryCtx | MutationCtx;

/** The walk-in behind each of `artistIds`, for a caller without
 *  visitors.read. Null when the caller may see walk-in contacts (nothing
 *  to scrub). */
export async function hiddenWalkInsById(
  ctx: DbCtx,
  artistIds: Iterable<string>,
): Promise<Map<string, Doc<"artists">> | null> {
  const caps = await callerCapabilities(ctx);
  if (canSeeWalkInContacts(caps)) return null;
  const out = new Map<string, Doc<"artists">>();
  for (const id of new Set(artistIds)) {
    const artist = await ctx.db.get(id as Doc<"artists">["_id"]);
    if (artist && isWalkInClient(artist)) out.set(id, artist);
  }
  return out;
}

/** A copy of `doc` with the given string fields scrubbed of the walk-in's
 *  email and phone, and `bookedContact` dropped. */
export function scrubWalkInFields<T extends object>(
  doc: T,
  artist: ContactLike,
  fields: readonly string[],
  dropBookedContact = false,
): T {
  const out: Record<string, unknown> = { ...(doc as Record<string, unknown>) };
  for (const f of fields) {
    if (typeof out[f] === "string") out[f] = scrubWalkInText(out[f] as string, artist);
  }
  const next = out as T;
  return dropBookedContact ? stripBookedContact(next) : next;
}

/** Sessions as a caller without visitors.read may see them: for a session
 *  whose artist is a walk-in, the booked contact is dropped and the
 *  session's free text is scrubbed of the walk-in's email and phone. The
 *  artist is read from each row's `artistId`. */
export async function scrubWalkInSessions<T extends object>(
  ctx: DbCtx,
  rows: T[],
  fields: readonly string[] = SESSION_TEXT_FIELDS,
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const idOf = (r: T) => (r as { artistId?: unknown }).artistId;
  const ids = rows.map(idOf).filter((id): id is string => typeof id === "string");
  if (ids.length === 0) return rows;
  const hidden = await hiddenWalkInsById(ctx, ids);
  if (!hidden || hidden.size === 0) return rows;
  return rows.map((r) => {
    const id = idOf(r);
    const artist = typeof id === "string" ? hidden.get(id) : undefined;
    return artist ? scrubWalkInFields(r, artist, fields, true) : r;
  });
}

/** One session, scrubbed as scrubWalkInSessions does. */
export async function scrubWalkInSession<T extends object>(ctx: DbCtx, row: T): Promise<T> {
  return (await scrubWalkInSessions(ctx, [row]))[0];
}

/** Rows that belong to one session (its recall sheet, its staff notes),
 *  scrubbed of that session's walk-in artist's email and phone in `fields`,
 *  for a caller without visitors.read. */
export async function scrubWalkInSessionChildren<T extends object>(
  ctx: DbCtx,
  session: { artistId?: unknown },
  rows: T[],
  fields: readonly string[],
): Promise<T[]> {
  if (rows.length === 0 || typeof session.artistId !== "string") return rows;
  const hidden = await hiddenWalkInsById(ctx, [session.artistId]);
  const artist = hidden?.get(session.artistId);
  if (!artist) return rows;
  return rows.map((r) => scrubWalkInFields(r, artist, fields));
}

/** Free-text fields on a song document. */
export const SONG_TEXT_FIELDS = ["title", "brief"] as const;

/** Songs whose artist is a walk-in, with the walk-in's email and phone
 *  scrubbed from the song's free text (title, brief) and from reference
 *  track notes, for a caller without visitors.read. */
export async function scrubWalkInSongs<T extends object>(ctx: DbCtx, rows: T[]): Promise<T[]> {
  if (rows.length === 0) return rows;
  const ids = rows.map((r) => (r as { artistId?: unknown }).artistId).filter((id): id is string => typeof id === "string");
  if (ids.length === 0) return rows;
  const hidden = await hiddenWalkInsById(ctx, ids);
  if (!hidden || hidden.size === 0) return rows;
  return rows.map((r) => {
    const id = (r as { artistId?: unknown }).artistId;
    const artist = typeof id === "string" ? hidden.get(id) : undefined;
    if (!artist) return r;
    const out = scrubWalkInFields(r, artist, SONG_TEXT_FIELDS) as T & { referenceTracks?: unknown };
    if (Array.isArray(out.referenceTracks)) {
      out.referenceTracks = out.referenceTracks.map((t: Record<string, unknown>) => ({
        ...t,
        title: typeof t.title === "string" ? scrubWalkInText(t.title, artist) : t.title,
        note: typeof t.note === "string" ? scrubWalkInText(t.note, artist) : t.note,
      }));
      for (const t of out.referenceTracks as Record<string, unknown>[]) {
        if (t.note === undefined) delete t.note;
      }
    }
    return out;
  });
}

/** Projects for a caller without visitors.read: every walk-in's email and
 *  phone is scrubbed from the project's name and notes, and from its task
 *  titles. A project has no artist column, so all of the studio's walk-ins
 *  are matched. */
export async function scrubWalkInProjects<T extends object>(ctx: DbCtx, orgId: string, rows: T[]): Promise<T[]> {
  if (rows.length === 0) return rows;
  const caps = await callerCapabilities(ctx);
  if (canSeeWalkInContacts(caps)) return rows;
  const walkIns = await walkInArtistsOf(ctx, orgId);
  if (walkIns.length === 0) return rows;
  return rows.map((r) => {
    let out = r as T & { tasks?: unknown };
    for (const w of walkIns) {
      out = scrubWalkInFields(out, w, ["name", "notes"]);
      if (Array.isArray(out.tasks)) {
        out = { ...out, tasks: out.tasks.map((t: Record<string, unknown>) => scrubWalkInFields(t, w, ["title"])) };
      }
    }
    return out;
  });
}
