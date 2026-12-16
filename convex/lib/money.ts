/** Format integer cents as USD - for activity lines and notification copy. */
export function money(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/* Money, and who may see it.
 *
 * The floor runs the room: engineers, assistants, producers, interns, artist
 * relations. The books belong to owners, managers and accountants. Someone on
 * the floor never sees what a session is worth, what a client has paid, what
 * the gear or the software cost, or what anybody is paid - not on a screen,
 * not in a query answer, and not in the copy a phone keeps. An owner can also
 * take the money away from managers (`orgs.managersSeeMoney`, applied in
 * lib/access.ts), and everything below follows from the capabilities alone.
 *
 * Two capabilities carry it, both already in the policy:
 *   invoices.read  client money: rates, deposits, balances, what a client is
 *                  worth, what the gear, software and licences cost
 *   insights.read  the books: pay rates, payroll, expenses, revenue
 *
 * Hiding a figure in a view is presentation. This file is the boundary. Every
 * read that returns one of these fields passes its rows through `redactMoney`,
 * and so does the device mirror, whose copy outlives the session that fetched
 * it. The field lists are checked against the schema by money.test.ts, because
 * a misspelt field name here is not a type error - it is a leak. */

export type MoneySight = {
  /** Client money: holds `invoices.read`. */
  money: boolean;
  /** The books: holds `insights.read`. */
  books: boolean;
};

export function moneySight(capabilities: ReadonlySet<string>): MoneySight {
  return {
    money: capabilities.has("invoices.read"),
    books: capabilities.has("insights.read"),
  };
}

/** Top-level fields that are client money, per table. */
export const MONEY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  sessions: [
    "rateCents", "depositCents", "depositPaid", "depositForfeited",
    "amountPaidCents", "cancellationFeeCents", "listValueCents", "balanceRemindedAt",
  ],
  artists: ["lifetimeValueCents", "stripeCustomerId", "defaultPaymentMethodId"],
  rooms: ["hourlyRateCents", "depositPct", "paymentMode"],
  bookableServices: ["priceCents", "depositPct"],
  equipment: ["currentValueCents", "purchaseCents", "rentalPriceCents"],
  softwareLicenses: ["costCents"],
  opportunities: ["valueCents"],
  licenses: ["priceCents"],
  syncOpportunities: ["feeCents"],
};

/** Top-level fields that are the books, per table. */
export const BOOKS_FIELDS: Readonly<Record<string, readonly string[]>> = {
  members: ["payRateCents", "payType", "commissionPct"],
  timeEntries: ["rateCentsSnapshot"],
};

/** Payment-processor handles. No person needs these on a device, whatever
 *  their role: a device needs what was paid, never the processor's key to it. */
export const PROCESSOR_FIELDS: Readonly<Record<string, readonly string[]>> = {
  artists: ["stripeCustomerId", "defaultPaymentMethodId"],
};

/* What a device is sent in place of a figure it may not see.
 *
 * A phone decodes each mirrored row into a type generated from the schema, and
 * a required field that is simply missing fails the whole row: an engineer's
 * schedule would come up empty on every build already installed. So the device
 * copy keeps the column and loses the number - a zero, a false - while a query
 * answer for the web drops the field outright. money.test.ts checks that every
 * required money field has one and no optional field does. */
export const MIRROR_PLACEHOLDERS: Readonly<Record<string, Readonly<Record<string, number | boolean>>>> = {
  sessions: { rateCents: 0, depositCents: 0, depositPaid: false },
  artists: { lifetimeValueCents: 0 },
  bookableServices: { priceCents: 0 },
  equipment: { currentValueCents: 0, purchaseCents: 0 },
  softwareLicenses: { costCents: 0 },
  opportunities: { valueCents: 0 },
  licenses: { priceCents: 0 },
};

/** "drop" removes a figure (query answers); "placeholder" keeps a required
 *  column with a zero or false in it (the device mirror). */
export type RedactMode = "drop" | "placeholder";

/** A copy of `doc` without the money this caller may not see. Returns the same
 *  object untouched when there is nothing to strip, so the common owner path
 *  allocates nothing.
 *
 *  Sessions also carry money one level down - an add-on's price - which a
 *  top-level list cannot reach, so those are stripped here by name. */
export function redactMoney<T extends object>(
  table: string,
  doc: T,
  sight: MoneySight,
  mode: RedactMode = "drop",
): T {
  const drop = [
    ...(sight.money ? [] : (MONEY_FIELDS[table] ?? [])),
    ...(sight.books ? [] : (BOOKS_FIELDS[table] ?? [])),
  ];
  const nested = !sight.money && table === "sessions";
  if (drop.length === 0 && !nested) return doc;

  const out: Record<string, unknown> = { ...(doc as Record<string, unknown>) };
  const placeholders = mode === "placeholder" ? (MIRROR_PLACEHOLDERS[table] ?? {}) : {};
  for (const field of drop) {
    if (!(field in out)) continue;
    if (field in placeholders) out[field] = placeholders[field];
    else delete out[field];
  }
  if (nested) {
    const blank = mode === "placeholder" ? 0 : undefined;
    if (Array.isArray(out.addOns)) out.addOns = withField(out.addOns, "priceCents", blank);
    if (Array.isArray(out.serviceAddOns)) out.serviceAddOns = withField(out.serviceAddOns, "amountCents", blank);
  }
  return out as T;
}

/** Each item with `field` replaced by `value`, or removed when `value` is undefined. */
function withField(list: unknown[], field: string, value: number | undefined): unknown[] {
  return list.map((item) => {
    if (!item || typeof item !== "object" || !(field in item)) return item;
    const copy: Record<string, unknown> = { ...(item as Record<string, unknown>) };
    if (value === undefined) delete copy[field];
    else copy[field] = value;
    return copy;
  });
}

/** Each row of a list, redacted. */
export function redactEach<T extends object>(
  table: string,
  rows: T[],
  sight: MoneySight,
  mode: RedactMode = "drop",
): T[] {
  if (sight.money && sight.books) return rows;
  return rows.map((row) => redactMoney(table, row, sight, mode));
}

/* ------------------------------------------------------------------ */
/* Activity and message text                                           */
/* ------------------------------------------------------------------ */

/* The activity log and the message log are prose, written once with the
 * figures in them ("$150 deposit payment cleared", "rate now $400"). A
 * field list cannot reach inside a sentence, so these are filtered on the way
 * out for anyone without `invoices.read`:
 *   1. a row of a money kind is dropped (a payment, an invoice, a fee, a comp);
 *   2. the two floor actions that append a figure to an otherwise floor-only
 *      line ("extended by 30 min - rate now $400", "Neve added (+$50)") lose
 *      just the figure;
 *   3. any row that still prints a dollar amount is dropped. A dropped row is
 *      better than a leaked figure; nothing reads these rows as data. */
const MONEY_ACTIVITY_KIND = /^(payment|invoice|package|payout|license|royalty|expense|pricing|opportunity\.converted|booking\.forfeited|session\.comp(?:\.|$)|session\.package|session\.[a-z_]+\.fee|session\.no_show|settings\.managers_money|ops\.)/;
const RATE_SUFFIX = / - rate now [^\s]+/;
const ADDON_SUFFIX = / \(\+[^)]*\)/;

/* Currency amounts in prose. The original form is a leading symbol
 * (`$15k`, `£20`). That misses LLM/hand-written wording, so we also
 * catch a trailing symbol (`15 €`, fullwidth `＄15`), a currency code
 * or the word "dollars"/"bucks" next to an amount (`USD 1200`,
 * `1,200 dollars`, `2,000 bucks`), a case-sensitive `US$1200`, simple
 * spelled-out amounts (`fifteen thousand dollars`), and a k/m suffix
 * next to a money word (`15k fee`, `1.5m deal`). Bare "rate" is not a
 * money word: `sample/bit/frame rate of 48k` and `rate of 48k` stay
 * unflagged; a bare number after a cued rate (`day rate of 500`)
 * and `15k rate` / `pay rate of 48k` still count. Plain
 * numbers (`15 takes`, `BPM 120`) and money words alone stay unflagged. */
const MONEY_WORDS = "fee|deal|invoice|payment|deposit|balance|quote|payout|revenue|price|cost|billing|billed";
const RATE_CUE = "pay|hourly|daily|day|session|studio|room|billable|billing";
const MONEY_AMOUNT = new RegExp(
  [
    "[$£€＄]\\s?\\d",
    "\\d\\s*[$£€＄]",
    "\\b(?:usd|eur|gbp|cad|aud)\\s*[$£€＄]?\\s*\\d",
    "\\d[\\d,]*(?:\\.\\d+)?\\s*(?:usd|eur|gbp|cad|aud)\\b",
    "\\d[\\d,]*(?:\\.\\d+)?\\s*(?:dollars?|bucks?)\\b",
    "\\b(?:dollars?|bucks?)\\s+\\d",
    `\\d+(?:\\.\\d+)?\\s?[km]\\b\\s+(?:${MONEY_WORDS}|rate)\\b`,
    `\\b(?:${MONEY_WORDS})\\b(?:\\s+of)?\\s+\\d+(?:\\.\\d+)?\\s?[km]\\b`,
    `\\b(?:${RATE_CUE})\\s+rate\\b(?:\\s+of)?\\s+\\d+(?:\\.\\d+)?(?:\\s?[km])?\\b`,
  ].join("|"),
  "i",
);
// Case-sensitive US$ / US $ only. Bare "US 1200" is ambiguous
// ("tell US 1200 people") and is not treated as money.
const US_PREFIX = /\bUS\s*\$\s*\d/;
const NUMBER_WORD =
  "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million";
const SPELLED_MONEY = new RegExp(
  `\\b(?:${NUMBER_WORD})(?:[\\s-]+(?:and\\s+)?(?:${NUMBER_WORD}))*\\s+(?:dollars?|bucks?)\\b`,
  "i",
);

/** True when this prose carries a currency amount. */
export function mentionsMoney(...text: Array<string | undefined | null>): boolean {
  return text.some((t) => !!t && (MONEY_AMOUNT.test(t) || US_PREFIX.test(t) || SPELLED_MONEY.test(t)));
}

/** Activity rows without the money this caller may not see. Same rows back for
 *  someone who holds `invoices.read`. */
export function redactActivity<T extends { kind: string; summary: string }>(rows: T[], sight: MoneySight): T[] {
  if (sight.money) return rows;
  const out: T[] = [];
  for (const row of rows) {
    if (MONEY_ACTIVITY_KIND.test(row.kind)) continue;
    const summary = row.summary.replace(RATE_SUFFIX, "").replace(ADDON_SUFFIX, "");
    if (mentionsMoney(summary)) continue;
    out.push(summary === row.summary ? row : { ...row, summary });
  }
  return out;
}

/** Notification (sent message) rows without money: payment and balance mail
 *  and anything that prints a figure. */
export function redactMessages<T extends { kind?: string; subject?: string; body?: string }>(rows: T[], sight: MoneySight): T[] {
  if (sight.money) return rows;
  return rows.filter(
    (r) => !(r.kind && /^(payment|invoice|balance|deposit|package|session\.paylink|booking\.deposit)/.test(r.kind)) && !mentionsMoney(r.subject, r.body),
  );
}


/** Insights and agent-insight rows. There is no complete money-kind flag
 *  (kind "revenue" is one, but "risk" / "opportunity" also carry fees and
 *  comps, and agent insights have no kind at all), so a dropped row is the
 *  rule: better than a redacted "$15k" that still points at a fee. We drop
 *    1. kind "revenue" (the only kind that is always money, even with no $);
 *    2. any remaining row whose title, body or explanation prints a currency
 *       amount (`mentionsMoney`). That is the fallback that catches
 *       "shortlisted the topline at a $15k fee" and "Comp leakage: $8,000". */
// Drop money-bearing insight rows rather than regex-redact figures in
// place. "revenue" is the only always-money kind, but risk/opportunity
// (and agent insights with no kind) embed fees and comps in prose; a
// dropped row is better than a half-redacted "$15k fee", same rule as
// redactActivity. Kind flag first, mentionsMoney as the fallback.
const MONEY_INSIGHT_KIND = /^(revenue)$/;

export function redactInsights<T extends { kind?: string; title?: string; body?: string; explanation?: string }>(
  rows: T[],
  sight: MoneySight,
): T[] {
  if (sight.money) return rows;
  return rows.filter(
    (r) => !(r.kind && MONEY_INSIGHT_KIND.test(r.kind)) && !mentionsMoney(r.title, r.body, r.explanation),
  );
}

/** Agent-approval rows. Invoice/payment action types are always money.
 *  We filter the row out rather than stripping amountCents: a floor
 *  user must not approve a $4,200 invoice they cannot see, and a
 *  dropped row matches redactInsights. Staff whose job is the
 *  approval still see everything when they hold invoices.read; floor
 *  roles still receive non-money work (schedule a session, deliver
 *  files, a session email with no figure). A leftover *Cents key or a
 *  mentionsMoney title/payload is also dropped, fail-closed. */
const MONEY_APPROVAL_TYPE = /^(create_invoice|update_invoice)$/;

function payloadHasMoney(payload: unknown): boolean {
  if (payload == null) return false;
  if (typeof payload === "string") return mentionsMoney(payload);
  if (typeof payload !== "object") return false;
  if (Array.isArray(payload)) return payload.some(payloadHasMoney);
  for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
    if (/cents$/i.test(k) && v != null) return true;
    if (payloadHasMoney(v)) return true;
  }
  return false;
}

export type ApprovalMoneyFields = {
  actionType?: string;
  title?: string;
  explanation?: string;
  proposedPayload?: unknown;
};

/** Same predicate listApprovals uses to hide a row. Approve/reject
 *  must call this so a hidden invoice cannot be decided by id. */
export function isMoneyApproval(row: ApprovalMoneyFields): boolean {
  return (
    !!(row.actionType && MONEY_APPROVAL_TYPE.test(row.actionType)) ||
    mentionsMoney(row.title, row.explanation) ||
    payloadHasMoney(row.proposedPayload)
  );
}

export function redactApprovals<T extends ApprovalMoneyFields>(rows: T[], sight: MoneySight): T[] {
  if (sight.money) return rows;
  return rows.filter((r) => !isMoneyApproval(r));
}

/** AI artifact cards: drop a money-bearing title/summary/body, same
 *  rule as insights. There is no reliable money-kind flag (weekly
 *  briefings mix studio notes with revenue). */
export function redactArtifacts<T extends { kind?: string; title?: string; summary?: string; body?: string }>(
  rows: T[],
  sight: MoneySight,
): T[] {
  if (sight.money) return rows;
  return rows.filter((r) => !mentionsMoney(r.title, r.summary, r.body));
}
