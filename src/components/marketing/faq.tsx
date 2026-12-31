import { Plus } from "lucide-react";
import { Reveal } from "./reveal";
import { GhostWord } from "./ghost-word";

/* Native <details> accordion - no client JS, fully accessible. The chevron
   rotates via the open: variant on each details element. */
const FAQS = [
  {
    q: "Do I need a separate payment processor?",
    a: "No. Pulse connects your own Stripe account, so client deposits, invoices and payments land directly in your bank. Pulse takes no cut of your client payments.",
  },
  {
    q: "Do my clients need an account to book or pay?",
    a: "No. Your booking pages, deposit links and invoices are public and token-secured. Clients book and pay without signing up for anything.",
  },
  {
    q: "Can I cancel or change plans anytime?",
    a: "Yes. Plans are month to month with no contract, or yearly with two months free. Upgrade, downgrade or cancel any time from your billing portal, and changes are prorated. See every plan on the pricing page.",
  },
  {
    q: "What does the AI studio manager do?",
    a: "It suggests the next step and does it when you approve: chasing unpaid deposits, following up on new leads, filling cancellations, drafting client replies, flagging no-show and scheduling risks, and scoring your studio's profitability so you can see where to make more money. It works inside your studio only and never sees another studio's data. Included on the Growth and Max plans.",
  },
  {
    q: "Does Pulse handle song splits and rights?",
    a: "Yes. Move every song from demo to release, capture each contributor's split, collect legally binding e-signatures, and store ISRC and ISWC. Pulse holds a release until the split sheet is fully signed, so no song goes out with an unsigned split.",
  },
  {
    q: "Can I bring my whole team?",
    a: "Yes. Every plan includes team logins with roles and no per-seat fees. Growth and Max add the staff schedule, clocking in on a phone and staff hours tracked for payroll, so engineers and managers all work from the same studio workspace.",
  },
  {
    q: "Is the booking page branded as my studio?",
    a: "Yes. On every plan your booking and payment pages carry your studio's name, logo and colors. Growth puts your brand inside the app, and Max puts your brand on the whole app.",
  },
];

export function Faq() {
  return (
    <section id="faq" className="relative overflow-hidden px-4 py-24 lg:px-8">
      <GhostWord word="ANSWERS" />
      <div className="relative z-10 mx-auto max-w-3xl">
        <Reveal className="text-center">
          <p className="chrome-meta text-steel">Recording studio software FAQ</p>
          <h2 className="chrome-display mt-4 text-4xl text-bone sm:text-5xl">
            Studio software, <span className="text-gold">answered</span>
          </h2>
        </Reveal>

        <div className="mt-12 space-y-3">
          {FAQS.map((item, i) => (
            <Reveal key={item.q} delay={i * 60}>
              <details className="group rounded-chrome border border-graphite/50 bg-obsidian/50 transition-colors open:border-gold/50 hover:border-bone/40">
                <summary className="font-grotesk flex cursor-pointer list-none items-center justify-between gap-4 p-5 text-left text-base font-semibold tracking-[-0.01em] text-bone [&::-webkit-details-marker]:hidden">
                  {item.q}
                  <Plus className="size-4 shrink-0 text-gold transition-transform duration-300 group-open:rotate-45" />
                </summary>
                <p className="font-grotesk px-5 pb-5 text-sm leading-relaxed text-mist/75">{item.a}</p>
              </details>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
