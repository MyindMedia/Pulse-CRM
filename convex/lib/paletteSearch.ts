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
 *  A bare "42" searches the zero-padded digit forms (0042, 042, …) so it can
 *  hit INV-0042. It does not search "INV-0042": that tokenises to `inv` and
 *  would match every INV- invoice. The INV- prefix is only kept when the
 *  person already typed it. */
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
      for (const width of [4, 5, 3, 6]) {
        if (digits.length < width) add(digits.padStart(width, "0"));
      }
    }
  }
  return out.slice(0, 6);
}

/** Exact invoice numbers to look up by org + number (not through the search
 *  index). A bare "42" becomes INV-0042, INV-042, and the padded digit forms.
 *  These strings never go through search_number, so the token `inv` cannot
 *  pull in every INV- invoice. */
export function invoiceExactNumbers(term: string): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (s && !out.includes(s)) out.push(s);
  };
  for (const tok of [term, ...term.split(/\s+/).filter(Boolean)]) {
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
  return out.slice(0, 12);
}

/** True when the query mentions a number, so invoice hits must actually
 *  match that number (not just share an `inv` search token). */
export function hasNumberToken(term: string): boolean {
  return FOLD(term).split(/\s+/).some((tok) => DIGITS(tok).length > 0);
}

/** Last run of digits in a number ("INV-0042" → "0042", "2026-0107" → "0107"). */
function lastDigitGroup(number: string): string {
  const m = number.match(/(\d+)(?!.*\d)/);
  return m ? m[1] : DIGITS(number);
}

/** Strip leading zeros so "0042" and "42" are the same number. */
function canonDigits(digits: string): string {
  const s = digits.replace(/^0+/, "");
  return s.length > 0 ? s : "0";
}

/** 0 = exact number (or the same digits, ignoring leading zeros), 1 = prefix, 2 = the rest. */
export function invoiceRank(number: string, term: string): number {
  const n = FOLD(number);
  const nd = DIGITS(n);
  const group = lastDigitGroup(number);
  const tokens = [FOLD(term), ...FOLD(term).split(/\s+/).filter(Boolean)];
  let best = 2;
  for (const tok of tokens) {
    const td = DIGITS(tok);
    if (
      n === tok ||
      (td.length > 0 && (nd === td || group === td || canonDigits(group) === canonDigits(td)))
    ) {
      return 0;
    }
    if (n.startsWith(tok) || (td.length > 0 && (nd.startsWith(td) || group.startsWith(td)))) {
      best = Math.min(best, 1);
    }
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

/** Rank, and when the query has a number, drop rows that only matched an
 *  `inv` token (or a client-name follow-up) and do not actually match it.
 *  "999" then returns no invoices, not the eight newest INV- rows. */
export function selectInvoices<T extends { number: string; _creationTime: number }>(rows: readonly T[], term: string): T[] {
  const hits = hasNumberToken(term) ? rows.filter((r) => invoiceRank(r.number, term) < 2) : rows;
  return rankInvoices(hits, term);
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
