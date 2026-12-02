/* Shared limits and ranking for the Cmd-K palette (search.commandPalette on
   the server, command-palette-dialog.tsx in the browser). One file so the two
   sides cannot disagree about when a search starts or how much comes back. */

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

/** Strip combining marks so "Zébulon" and "Zebulon" are the same query. */
export function foldAccents(raw: string): string {
  return raw.normalize("NFKD").replace(/\p{M}/gu, "");
}

/** The query the server will actually run, or "" when it is too short. */
export function paletteTerm(raw: string): string {
  const t = foldAccents(raw).trim().slice(0, PALETTE_MAX_QUERY).trim();
  return t.length >= PALETTE_MIN_QUERY ? t : "";
}

const FOLD = (s: string) => foldAccents(s).toLowerCase();
const DIGITS = (s: string) => s.replace(/\D/g, "");

/** Extra invoice-number queries to run alongside the raw term. Bounded.
 *  "INV-0042" and a trailing "42" both produce the padded INV-0042 form so
 *  a mid-token numeric query can still hit the number index. */
export function invoiceSearchTerms(term: string): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (s && !out.includes(s)) out.push(s);
  };
  add(term);
  for (const tok of term.split(/\s+/).filter(Boolean)) {
    add(tok);
    const digits = DIGITS(tok);
    if (digits.length >= 1 && digits.length <= 8) {
      add(digits);
      add(`INV-${digits}`);
      for (const width of [4, 5, 3, 6]) {
        if (digits.length < width) {
          const padded = digits.padStart(width, "0");
          add(padded);
          add(`INV-${padded}`);
        }
      }
    }
  }
  return out.slice(0, 6);
}

/** 0 = exact number (or same digits), 1 = prefix, 2 = the rest. */
export function invoiceRank(number: string, term: string): number {
  const n = FOLD(number);
  const nd = DIGITS(n);
  const tokens = [FOLD(term), ...FOLD(term).split(/\s+/).filter(Boolean)];
  let best = 2;
  for (const tok of tokens) {
    const td = DIGITS(tok);
    if (n === tok || (td.length > 0 && nd === td)) return 0;
    if (n.startsWith(tok) || (td.length > 0 && nd.startsWith(td))) best = Math.min(best, 1);
  }
  return best;
}

export function rankInvoices<T extends { number: string; _creationTime: number }>(rows: readonly T[], term: string): T[] {
  return [...rows].sort((a, b) => {
    const ra = invoiceRank(a.number, term);
    const rb = invoiceRank(b.number, term);
    if (ra !== rb) return ra - rb;
    return b._creationTime - a._creationTime;
  });
}

/** 0 = exact name, 1 = prefix (start of the name or of a word), 2 = the rest. */
export function nameRank(name: string, term: string): number {
  const n = FOLD(name);
  const t = FOLD(term);
  if (n === t) return 0;
  if (n.startsWith(t) || n.split(/\s+/).some((w) => w.startsWith(t))) return 1;
  return 2;
}

export function sortClients<T extends { name: string }>(rows: readonly T[], term: string): T[] {
  return [...rows].sort((a, b) => {
    const ra = nameRank(a.name, term);
    const rb = nameRank(b.name, term);
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  });
}

/** Upcoming soonest first, then past ones most recent first. Used on the
 *  server before the cap (so the soonest session is not dropped) and again
 *  in the browser if the clock has moved. */
export function orderSessions<T extends { startTime: number }>(rows: readonly T[], now: number): T[] {
  const upcoming = rows.filter((r) => r.startTime >= now).sort((a, b) => a.startTime - b.startTime);
  const past = rows.filter((r) => r.startTime < now).sort((a, b) => b.startTime - a.startTime);
  return [...upcoming, ...past];
}
