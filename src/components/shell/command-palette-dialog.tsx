"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { Command, defaultFilter } from "cmdk";
import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { NAV } from "@/lib/nav";
import { useCapabilities } from "@/lib/use-capabilities";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { entityHref, invoiceHref, sessionHref } from "@/lib/entity-href";
import { money } from "@/lib/format";
import {
  PALETTE_DEBOUNCE_MS,
  SEARCHING_COPY,
  SEARCH_ERROR_COPY,
  orderSessions,
  paletteCopy,
  paletteQueryArgs,
  paletteState,
  paletteTerm,
} from "@/lib/palette";
import { Music2, Users, ArrowRight, Plus, CalendarClock, Receipt } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";

const QUICK_ACTIONS: { label: string; href: string; icon: typeof Plus; feature: string; capability?: string }[] = [
  { label: "New song", href: "/songs?new=1", icon: Plus, feature: "songs" },
  { label: "Add artist", href: "/roster?new=1", icon: Plus, feature: "clients" },
  { label: "Book a session", href: "/calendar?new=1", icon: Plus, feature: "calendar" },
  { label: "Create invoice", href: "/payments?new=1", icon: Plus, feature: "payments", capability: "invoices.send" },
];

/** Rows that came from the server carry this value prefix. The server has
 *  already matched them, so cmdk's own text filter must not hide them (a
 *  session found by its client's name does not contain that name). */
const SERVER_ROW = "srv:";
const filter = (value: string, search: string, keywords?: string[]) =>
  value.startsWith(SERVER_ROW) ? 1 : defaultFilter(value, search, keywords);

/** The palette itself; loaded by CommandPalette (command-palette.tsx) the
 *  first time it opens. It fetches nothing until two characters are typed and
 *  the typing has paused (see search.commandPalette in convex/search.ts). */
export default function CommandPaletteDialog({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = React.useState("");
  // Hide nav features the agency has disabled for this sub-account (matches sidebar).
  const org = useQuery(api.orgs.current);
  const disabled = new Set(org?.disabledFeatures ?? []);
  // And what this person's role cannot reach, the way the sidebar hides it: a
  // search box that offers Payroll to an engineer is the same leak as a link.
  const { can, loaded } = useCapabilities();
  const allowed = (capability?: string) => !capability || (loaded && can(capability));
  const navItems = NAV.filter((item) => (!item.feature || !disabled.has(item.feature)) && allowed(item.capability));
  const quickActions = QUICK_ACTIONS.filter((a) => !disabled.has(a.feature) && allowed(a.capability));
  // Copy only. The server decides whether invoices are searched at all.
  const invoices = allowed("invoices.read") && !disabled.has("payments");
  const copy = paletteCopy(invoices);

  const close = (next: React.SetStateAction<boolean>) => {
    setOpen(next);
    // A reopened palette starts empty, not on the last search.
    if (next === false) setQuery("");
  };
  const go = (href: string, inPlace = false) => {
    close(false);
    router.push(href, inPlace ? { scroll: false } : undefined);
  };
  const here = () => ({ pathname, search: typeof window === "undefined" ? "" : window.location.search });

  const typed = paletteTerm(query);
  const settled = useDebouncedValue(typed, PALETTE_DEBOUNCE_MS);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={close}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="anim-overlay fixed inset-0 z-50 bg-ink/80 backdrop-blur-sm" />
        <DialogPrimitive.Content
          className="anim-pop fixed left-1/2 top-[12vh] z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-chrome glass-liquid shadow-elev-4 text-bone"
          aria-label={copy.dialogLabel}
          aria-describedby={undefined}
        >
          <DialogPrimitive.Title className="sr-only">{copy.dialogLabel}</DialogPrimitive.Title>
          <PaletteBody
            query={query}
            setQuery={setQuery}
            typed={typed}
            settled={settled}
            open={open}
            copy={copy}
            invoices={invoices}
            quickActions={quickActions}
            navItems={navItems}
            onGo={go}
            here={here}
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

type PaletteBodyProps = {
  query: string;
  setQuery: (q: string) => void;
  typed: string;
  settled: string;
  open: boolean;
  copy: ReturnType<typeof paletteCopy>;
  invoices: boolean;
  quickActions: typeof QUICK_ACTIONS;
  navItems: typeof NAV;
  onGo: (href: string, inPlace?: boolean) => void;
  here: () => { pathname: string; search: string };
  /** Test seam: the clock the session order is read against. */
  now?: () => number;
};

/** The input and the list: no dialog, no portal, so a test can render it. */
export function PaletteBody(p: PaletteBodyProps) {
  return (
    <Command
      loop
      filter={filter}
      className="[&_[cmdk-group-heading]]:overline [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5"
    >
      <div className="border-b border-graphite/50 px-3">
        <Command.Input
          autoFocus
          value={p.query}
          onValueChange={p.setQuery}
          placeholder={p.copy.placeholder}
          className="h-12 w-full bg-transparent text-sm text-bone placeholder:text-steel/70 outline-none"
        />
      </div>
      <Command.List className="max-h-[56vh] overflow-y-auto p-2">
        {/* "Nothing matches that." is for the short, local filter only. Once a
            search is in play the states below speak instead, so a slow load
            can never read as a failed search. */}
        {!p.typed && (
          <Command.Empty className="px-3 py-8 text-center text-sm text-steel/70">Nothing matches that.</Command.Empty>
        )}

        {p.typed && (
          <SearchBoundary key={p.typed}>
            <SearchResults {...p} />
          </SearchBoundary>
        )}

        <Command.Group heading="Quick actions">
          {p.quickActions.map((a) => (
            <Item key={a.label} onSelect={() => p.onGo(a.href)}>
              <a.icon className="size-4 text-gold" />
              {a.label}
            </Item>
          ))}
        </Command.Group>

        <Command.Group heading="Navigate">
          {p.navItems.map((n) => (
            <Item key={n.href} value={`go ${n.label} ${n.blurb}`} onSelect={() => p.onGo(n.href)}>
              <n.icon className="size-4 text-steel/70" />
              <span>{n.label}</span>
              <span className="ml-auto truncate text-xs text-steel/70">{n.blurb}</span>
            </Item>
          ))}
        </Command.Group>
      </Command.List>
    </Command>
  );
}

/** Runs the one bounded query, and only when it is time to: the palette is
 *  open, two characters are typed, and the typing has paused. */
function SearchResults(p: PaletteBodyProps) {
  const result = useQuery(api.search.commandPalette, paletteQueryArgs(p.open, p.typed, p.settled));
  return <ResultGroups {...p} result={result} />;
}

/** The result states and groups, from a result (or undefined while loading).
 *  Separate from the query so tests can hand it any answer. */
export function ResultGroups(
  p: Pick<PaletteBodyProps, "typed" | "settled" | "copy" | "invoices" | "onGo" | "here" | "now"> & {
    result: ServerResult | undefined;
  },
) {
  const state = paletteState({ typed: p.typed, settled: p.settled, result: p.result });
  if (state === "idle") return null;
  if (state === "searching") {
    return (
      <div role="status" className="px-3 py-3 text-sm text-steel/70">
        {SEARCHING_COPY}
      </div>
    );
  }
  if (state === "none" || !p.result) {
    return (
      <div role="status" className="px-3 py-6 text-center text-sm text-steel/70">
        {p.copy.noResults}
      </div>
    );
  }
  const r = p.result;
  const now = (p.now ?? Date.now)();
  const at = p.here();
  return (
    <>
      {r.clients.length > 0 && (
        <Command.Group heading="Clients">
          {r.clients.map((a) => (
            <Item key={a._id} value={`${SERVER_ROW}client:${a._id}`} onSelect={() => p.onGo(entityHref("client", a._id)!)}>
              <Users className="size-4 text-steel/70" />
              <span className="truncate">{a.name}</span>
              <Tag push>{a.type}</Tag>
              <ArrowRight className="size-3.5 text-steel/70" />
            </Item>
          ))}
        </Command.Group>
      )}
      {r.sessions.length > 0 && (
        <Command.Group heading="Sessions">
          {orderSessions(r.sessions, now).map((s) => (
            <Item
              key={s._id}
              value={`${SERVER_ROW}session:${s._id}`}
              onSelect={() => p.onGo(sessionHref(s._id, at), true)}
            >
              <CalendarClock className="size-4 text-steel/70" />
              <span className="truncate">{s.title}</span>
              <span className="truncate text-xs text-steel/70">{s.clientName}</span>
              <span className="ml-auto shrink-0 text-xs text-steel/70">{sessionWhen(s.startTime)}</span>
              <Tag>{s.status.replace("_", " ")}</Tag>
            </Item>
          ))}
        </Command.Group>
      )}
      {/* Only ever drawn for someone the server already searched invoices for;
          a person without invoices.read gets an empty list and no heading. */}
      {p.invoices && r.invoices.length > 0 && (
        <Command.Group heading="Invoices">
          {r.invoices.map((i) => (
            <Item
              key={i._id}
              value={`${SERVER_ROW}invoice:${i._id}`}
              onSelect={() => p.onGo(invoiceHref(i._id, at), true)}
            >
              <Receipt className="size-4 text-steel/70" />
              <span className="truncate">{i.number}</span>
              <span className="truncate text-xs text-steel/70">{i.clientName}</span>
              <span className="ml-auto shrink-0 text-xs text-steel/70">{money(i.amountCents)}</span>
              <Tag>{i.status}</Tag>
            </Item>
          ))}
        </Command.Group>
      )}
      {r.songs.length > 0 && (
        <Command.Group heading="Songs">
          {r.songs.map((s) => (
            <Item key={s._id} value={`${SERVER_ROW}song:${s._id}`} onSelect={() => p.onGo(entityHref("song", s._id)!)}>
              <Music2 className="size-4 text-steel/70" />
              <span className="truncate">{s.title}</span>
              <Tag push>{s.stage}</Tag>
              <ArrowRight className="size-3.5 text-steel/70" />
            </Item>
          ))}
        </Command.Group>
      )}
    </>
  );
}

export type ServerResult = {
  clients: { _id: string; name: string; type: string }[];
  sessions: { _id: string; title: string; clientName: string; startTime: number; status: string }[];
  invoices: { _id: string; number: string; clientName: string; status: string; amountCents: number }[];
  songs: { _id: string; title: string; stage: string }[];
};

function sessionWhen(ts: number) {
  return new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A failed search shows one line and leaves the palette usable; the rest of
 *  the dialog (actions, navigation) stays. Reset by key on every new term. */
export class SearchBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div role="alert" className="px-3 py-3 text-sm text-steel/70">
          {SEARCH_ERROR_COPY}
        </div>
      );
    }
    return this.props.children;
  }
}

function Tag({ children, push = false }: { children: React.ReactNode; push?: boolean }) {
  return (
    <span className={`${push ? "ml-auto " : ""}shrink-0 font-meta text-[0.625rem] uppercase text-steel/70`}>
      {children}
    </span>
  );
}

function Item({
  children,
  onSelect,
  value,
}: {
  children: React.ReactNode;
  onSelect: () => void;
  value?: string;
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-sm text-bone outline-none data-[selected=true]:bg-coal-2"
    >
      {children}
    </Command.Item>
  );
}
