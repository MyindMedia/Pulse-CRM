import type { AccountsResult, BankReconciliationResult, PeriodsResult, StatementsResult } from "./ledger-api";

/* The Books report's data contract. Every shape here is what the Phase A
   ledger API returns; the UI never builds money figures of its own. */

export type StatementsPayload = StatementsResult;
/** A chart account. `_id` is a string here so fixture and live rows share one type. */
export type AccountRow = Omit<AccountsResult[number], "_id"> & { _id: string };
export type BankRow = BankReconciliationResult["rows"][number];
export type PeriodRow = PeriodsResult[number];
export type Check = StatementsPayload["checks"][number];
export type Variance = NonNullable<StatementsPayload["variances"]>["balanceSheet"][number];

/** One journal entry as ledger.journal returns it (the fields the report reads). */
export type JournalEntryRow = {
  _id: string;
  entryDate: number;
  memo: string;
  paymentType?: { kind: string; raw?: string; card?: string };
  receiptStatus: "yes" | "no" | "pending";
  status: "posted" | "draft" | "void";
  totalCents: number;
  lines: { accountId: string; debitCents: number; creditCents: number; memo?: string }[];
};

export type StatementKind = "balanceSheet" | "incomeStatement" | "cashFlow";
