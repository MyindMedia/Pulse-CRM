/* Shared limits for the Cmd-K palette (search.commandPalette on the server,
   command-palette-dialog.tsx in the browser). One file so the two sides cannot
   disagree about when a search starts or how much comes back. */

/** Characters (after trim) before a search runs. One character shows the
 *  palette's actions and navigation, not a search. */
export const PALETTE_MIN_QUERY = 2;

/** Rows per group. Every branch of the query is capped at this or below. */
export const PALETTE_LIMIT = 8;

/** Longest query the server will look at. A search index only reads the first
 *  few terms anyway; this keeps a pasted paragraph from being one. */
export const PALETTE_MAX_QUERY = 80;

/** Quiet time after the last keystroke before the search is sent. */
export const PALETTE_DEBOUNCE_MS = 250;

/** The query the server will actually run, or "" when it is too short. */
export function paletteTerm(raw: string): string {
  const t = raw.trim().slice(0, PALETTE_MAX_QUERY).trim();
  return t.length >= PALETTE_MIN_QUERY ? t : "";
}
