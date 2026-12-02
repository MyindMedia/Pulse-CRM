import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Id } from "@convex/_generated/dataModel";
import { api } from "@convex/_generated/api";

/* The Books report UI's one doorway to the ledger (docs/LEDGER-API.md,
   phase B). Read-only by construction: it names the five report queries and
   no ledger write. convex/lib/agentScope.test.ts lets this file, alone in
   src/, name the ledger API, and fails if it ever names anything but these
   queries. Every Books component takes its refs and types from here. */
export const booksLedger = {
  periods: api.ledger.periods,
  statements: api.ledger.statements,
  accounts: api.ledger.accounts,
  journal: api.ledger.journal,
  bankReconciliation: api.ledger.bankReconciliation,
} as const;

/** A chart account's id, as the journal filter takes it. */
export type LedgerAccountId = Id<"ledgerAccounts">;
/** The journal query's filter argument. */
export type JournalServerFilter = NonNullable<FunctionArgs<typeof booksLedger.journal>["filter"]>;

export type StatementsResult = FunctionReturnType<typeof booksLedger.statements>;
export type AccountsResult = FunctionReturnType<typeof booksLedger.accounts>;
export type BankReconciliationResult = FunctionReturnType<typeof booksLedger.bankReconciliation>;
export type PeriodsResult = FunctionReturnType<typeof booksLedger.periods>;
