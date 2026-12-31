/* The command palette's pure rules: copy, ordering, filtering and which state
   to show. No React and no Convex here, so each rule has a plain unit test
   (palette.test.ts) and the dialog, the top bar and the boot skeleton cannot
   drift apart on what the search covers. */

import {
  PALETTE_DEBOUNCE_MS,
  PALETTE_MIN_QUERY,
  foldAccents,
  orderSessions,
  paletteTerm,
} from "@convex/lib/paletteSearch";

export { PALETTE_DEBOUNCE_MS, PALETTE_MIN_QUERY, foldAccents, orderSessions, paletteTerm };

/** Prefix on every server result's cmdk value. The server has already matched
 *  these rows, so the local filter must not hide them (a session found by its
 *  client's name does not contain that name). */
export const SERVER_ROW = "srv:";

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

function hasHits(result: PaletteResult) {
  return result.clients.length + result.sessions.length + result.invoices.length + result.songs.length > 0;
}

/** Which of the palette's states to show.
 *  - idle: under two characters typed. Actions and navigation only.
 *  - searching: still waiting, and there are no earlier results to keep.
 *  - none / results: a finished search, or earlier results kept on screen
 *    while a refined query loads (`prior`). */
export function paletteState(args: {
  /** What is typed now, already passed through paletteTerm. */
  typed: string;
  /** The debounced term the search was (or will be) sent with. */
  settled: string;
  /** undefined until the query answers. */
  result: PaletteResult | undefined;
  /** Last completed result, kept on screen while a refined query loads. */
  prior?: PaletteResult;
}): PaletteState {
  const { typed, settled, result, prior } = args;
  if (!typed) return "idle";
  if (typed === settled && result !== undefined) return hasHits(result) ? "results" : "none";
  if (prior && hasHits(prior)) return "results";
  return "searching";
}

/** True while a search is in flight or still debouncing, and earlier results
 *  are still on screen. The list stays put; a "Searching…" line may sit above. */
export function paletteRefining(args: {
  typed: string;
  settled: string;
  result: PaletteResult | undefined;
}): boolean {
  const { typed, settled, result } = args;
  return Boolean(typed) && (typed !== settled || result === undefined);
}

/** The argument for useQuery: the search only runs once the palette is open
 *  and the debounced term is the term typed; otherwise "skip". */
export function paletteQueryArgs(open: boolean, typed: string, settled: string): { q: string } | "skip" {
  return open && typed && typed === settled ? { q: settled } : "skip";
}

/** cmdk value of the first visible server row, in the same order the list
 *  renders (clients, then sessions by upcoming, then invoices, then songs). */
export function firstPaletteValue(
  result: {
    clients: readonly { _id: string }[];
    sessions: readonly { _id: string; startTime: number }[];
    invoices: readonly { _id: string }[];
    songs: readonly { _id: string }[];
  },
  invoices: boolean,
  now: number,
): string | undefined {
  if (result.clients[0]) return `${SERVER_ROW}client:${result.clients[0]._id}`;
  const session = orderSessions(result.sessions, now)[0];
  if (session) return `${SERVER_ROW}session:${session._id}`;
  if (invoices && result.invoices[0]) return `${SERVER_ROW}invoice:${result.invoices[0]._id}`;
  if (result.songs[0]) return `${SERVER_ROW}song:${result.songs[0]._id}`;
  return undefined;
}

type LooseFilter = (value: string, search: string, keywords?: string[]) => number;

/** While a server search is active, Navigate and Quick actions match only as
 *  a case- and accent-insensitive substring of their label (or keywords),
 *  never a fuzzy match against a description. That stops "Quasar" landing
 *  on Inventory. Server rows always stay visible. With an empty query the
 *  loose `fallback` (cmdk's default) is used so jumping to a screen still
 *  works on one letter. */
export function paletteItemFilter(
  value: string,
  search: string,
  keywords: string[] | undefined,
  fallback: LooseFilter,
): number {
  if (value.startsWith(SERVER_ROW)) return 1;
  const term = paletteTerm(search);
  if (!term) return fallback(value, search, keywords);
  const hay = foldAccents([value, ...(keywords ?? [])].join(" ")).toLowerCase();
  return hay.includes(foldAccents(term).toLowerCase()) ? 0.25 : 0;
}
