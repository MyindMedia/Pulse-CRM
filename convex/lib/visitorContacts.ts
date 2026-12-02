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
