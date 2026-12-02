/* The command palette's pure rules: copy, ordering and which state to show.
   No React and no Convex here, so each rule has a plain unit test
   (palette.test.ts) and the dialog, the top bar and the boot skeleton cannot
   drift apart on what the search covers. */

import {
  PALETTE_DEBOUNCE_MS,
  PALETTE_MIN_QUERY,
  paletteTerm,
} from "@convex/lib/paletteSearch";

export { PALETTE_DEBOUNCE_MS, PALETTE_MIN_QUERY, paletteTerm };

/** What the search promises, by whether this person may search invoices
 *  (invoices.read, and the Payments module on). Someone who cannot is never
 *  told invoices exist in any of these strings. */
export function paletteCopy(invoices: boolean) {
  return invoices
    ? {
        well: "Search clients, sessions, invoices",
        topbarLabel: "Search clients, sessions, and invoices",
        placeholder: "Search clients, sessions, invoices, or jump to a screen…",
        dialogLabel: "Search clients, sessions, invoices, or jump to a screen",
        noResults: "No clients, sessions, or invoices match.",
      }
    : {
        well: "Search clients, sessions",
        topbarLabel: "Search clients, sessions",
        placeholder: "Search clients, sessions, or jump to a screen…",
        dialogLabel: "Search clients, sessions, or jump to a screen",
        noResults: "No clients or sessions match.",
      };
}

export const SEARCHING_COPY = "Searching…";
export const SEARCH_ERROR_COPY = "Search could not run. Try again.";

export type PaletteResult = {
  clients: readonly unknown[];
  sessions: readonly unknown[];
  invoices: readonly unknown[];
  songs: readonly unknown[];
};

export type PaletteState = "idle" | "searching" | "results" | "none";

/** Which of the palette's states to show.
 *  - idle: under two characters typed. Actions and navigation only.
 *  - searching: still debouncing, or the query is in flight (`result` is
 *    undefined). Never "no results".
 *  - none / results: the search for exactly what is typed has finished. */
export function paletteState(args: {
  /** What is typed now, already passed through paletteTerm. */
  typed: string;
  /** The debounced term the search was (or will be) sent with. */
  settled: string;
  /** undefined until the query answers. */
  result: PaletteResult | undefined;
}): PaletteState {
  const { typed, settled, result } = args;
  if (!typed) return "idle";
  if (typed !== settled || result === undefined) return "searching";
  const any =
    result.clients.length + result.sessions.length + result.invoices.length + result.songs.length > 0;
  return any ? "results" : "none";
}

/** The argument for useQuery: the search only runs once the palette is open
 *  and the debounced term is the term typed; otherwise "skip". */
export function paletteQueryArgs(open: boolean, typed: string, settled: string): { q: string } | "skip" {
  return open && typed && typed === settled ? { q: settled } : "skip";
}

type SessionRow = { startTime: number };

/** Upcoming sessions soonest first, then past ones most recent first. The
 *  server returns them in search rank; "now" belongs to the browser. */
export function orderSessions<T extends SessionRow>(rows: readonly T[], now: number): T[] {
  const upcoming = rows.filter((r) => r.startTime >= now).sort((a, b) => a.startTime - b.startTime);
  const past = rows.filter((r) => r.startTime < now).sort((a, b) => b.startTime - a.startTime);
  return [...upcoming, ...past];
}
