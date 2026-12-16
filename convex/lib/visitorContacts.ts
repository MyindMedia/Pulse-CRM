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
  for (const v of phoneVariants(artist.phone)) {
    out = out.replace(new RegExp(escapeRe(v), "g"), HIDDEN_CONTACT);
  }
  return out as T;
}

/** A session document without the contact the booking was made with. */
export function stripBookedContact<T extends object>(session: T): T {
  if (!("bookedContact" in (session as Record<string, unknown>))) return session;
  const out: Record<string, unknown> = { ...(session as Record<string, unknown>) };
  delete out.bookedContact;
  return out as T;
}
