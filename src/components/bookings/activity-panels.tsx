"use client";

import type { ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { Mail, MessageSquare, Receipt } from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { money, relativeTime } from "@/lib/format";
import { titleCase } from "@/lib/labels";
import type { NotificationRow, PaymentRow } from "./types";
import { notificationNotSentNote } from "./types";
import { SessionLink } from "@/components/shell/entity-link";

/** The most recent cleared payments workspace-wide; each opens its booking. */
export function RecentPaymentsPanel() {
  const payments = useQuery(api.payments.recent, { limit: 8 }) as
    | PaymentRow[]
    | undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent payments</CardTitle>
        <CardDescription>Cleared payments across the workspace.</CardDescription>
      </CardHeader>
      <CardContent>
        {payments === undefined ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : payments.length === 0 ? (
          <p className="rounded-md border border-dashed border-graphite/60 py-8 text-center text-xs text-steel/70">
            No payments recorded yet.
          </p>
        ) : (
          <ul className="divide-y divide-hairline">
            {payments.map((p) => (
              <li key={p._id} className="py-1 first:pt-0 last:pb-0">
                <SessionLink
                  sessionId={p.sessionId}
                  className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-coal-2"
                >
                <span className="inline-flex min-w-0 items-center gap-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-md bg-coal-3 text-steel/70">
                    <Receipt className="size-3.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-bone">
                      {titleCase(p.kind)} payment
                    </span>
                    <span className="block truncate font-meta text-[0.625rem] uppercase tracking-wide text-steel/70">
                      {titleCase(p.provider)}
                      {p.payerName ? ` · ${p.payerName}` : ""}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-meta text-sm font-semibold tabular-nums text-positive">
                    {money(p.amountCents)}
                  </span>
                  <span className="block text-[0.625rem] text-steel/70">
                    {relativeTime(p.paidAt ?? p._creationTime)}
                  </span>
                </span>
                </SessionLink>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** The most recent confirmations and reminders; one about a booking opens it. */
export function MessagesPanel() {
  const messages = useQuery(api.notifications.recent, { limit: 8 }) as
    | NotificationRow[]
    | undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Messages</CardTitle>
        <CardDescription>
          Confirmations and reminders are emailed to the client and logged
          here with their delivery status.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {messages === undefined ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : messages.length === 0 ? (
          <p className="rounded-md border border-dashed border-graphite/60 py-8 text-center text-xs text-steel/70">
            No messages logged yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {messages.map((msg) => (
              <li key={msg._id}>
                <MessageShell sessionId={msg.sessionId}>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-bone">
                    {msg.channel === "email" ? (
                      <Mail className="size-3.5 shrink-0 text-steel/70" />
                    ) : (
                      <MessageSquare className="size-3.5 shrink-0 text-steel/70" />
                    )}
                    <span className="truncate">{msg.subject}</span>
                  </span>
                  <Badge tone="neutral">{msg.channel}</Badge>
                </div>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-steel">
                  {msg.body}
                </p>
                <p className="mt-1 font-meta text-[0.5625rem] uppercase tracking-wide text-steel/70">
                  {msg.recipient ? `${msg.recipient} · ` : ""}{relativeTime(msg._creationTime)}
                </p>
                {notificationNotSentNote(msg) && (
                  <p className="mt-1 text-[0.625rem] font-medium text-gold">{notificationNotSentNote(msg)}</p>
                )}
                </MessageShell>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** A message card: a link to its booking when it has one, plain otherwise. */
function MessageShell({ sessionId, children }: { sessionId?: string; children: ReactNode }) {
  const box = "block rounded-md border border-graphite/50 bg-coal-2 p-2.5";
  if (!sessionId) return <div className={box}>{children}</div>;
  return (
    <SessionLink sessionId={sessionId} className={`${box} transition-colors hover:border-graphite/70 hover:bg-coal-3`}>
      {children}
    </SessionLink>
  );
}
