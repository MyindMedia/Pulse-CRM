import Link from "next/link";
import { ArrowRight } from "@untitledui/icons";
import { marketingTiers } from "./pricing-tiers";
import { EARLY_ADOPTER_OPEN } from "@convex/lib/plans";
import { OFFER_PHRASE } from "@/app/pricing/model";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import { GhostWord } from "./ghost-word";

/* The homepage pricing band: the three plans at a glance, read from
   convex/lib/pricing.ts, and the way through to /pricing (the full page with
   the annual switch, the comparison table and checkout) or a demo. */

export function Pricing() {
  return (
    <section id="pricing" className="relative overflow-hidden bg-bone px-4 py-24 text-obsidian lg:px-8">
      <GhostWord word="PRICING" className="text-obsidian/[0.05]" />
      <div className="relative z-10 mx-auto max-w-6xl">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="chrome-meta text-obsidian/70">Pulse OS pricing</p>
          <h2 className="chrome-display mt-4 text-4xl leading-[1.05] text-obsidian sm:text-5xl">
            Three plans, <span className="pricing-accent not-italic">no contract</span>
          </h2>
          <p className="font-grotesk mt-5 text-[17px] font-medium leading-relaxed tracking-[-0.01em] text-obsidian/70">
            Month to month, no per-seat fees, and card payments go to your own Stripe with no
            booking commission.
          </p>
          {EARLY_ADOPTER_OPEN && (
            <p className="font-grotesk mt-3 text-[15px] font-semibold text-gold-dim" data-founding-offer>
              Founding offer: {OFFER_PHRASE}.
            </p>
          )}
        </Reveal>

        <ul className="mt-12 grid gap-5 md:grid-cols-3">
          {marketingTiers().map((t, i) => (
              <li key={t.tier} className="h-full">
                <Reveal
                  delay={i * 90}
                  className={cn(
                    "flex h-full flex-col rounded-chrome bg-paper p-6",
                    t.featured ? "border-2 border-gold-deep shadow-gold-soft" : "border border-graphite/20",
                  )}
                >
                  {t.introBadge && (
                    <p className="font-meta text-[0.625rem] uppercase tracking-[0.12em] text-[#6b5410]">
                      {t.introBadge}
                    </p>
                  )}
                  <h3 className="font-grotesk text-xl font-semibold text-pricing-card">{t.name}</h3>
                  <p className="font-grotesk mt-1.5 text-sm text-pricing-card-muted">{t.tagline}</p>
                  <p className="mt-5 flex items-baseline gap-1.5">
                    <span className="chrome-display text-5xl leading-[1.1] text-pricing-card">
                      {t.price}
                    </span>
                    <span className="font-meta text-xs text-pricing-card-muted">{t.cadence}</span>
                  </p>
                  {t.stepUp && (
                    <p className="font-grotesk mt-2 text-sm text-[#5a5a5a]">{t.stepUp}</p>
                  )}
                  {t.unlimitedStudios && (
                    <p className="font-grotesk mt-2 text-sm font-medium text-gold-deep">
                      Unlimited studios, one flat price
                    </p>
                  )}
                </Reveal>
              </li>
          ))}
        </ul>

        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/pricing"
            className="group inline-flex items-center gap-2 rounded-chrome bg-obsidian px-7 py-3 font-grotesk text-sm font-semibold uppercase tracking-[0.04em] text-bone transition-all hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-obsidian"
          >
            Compare plans
            <ArrowRight className="size-4" aria-hidden />
          </Link>
          <Link prefetch={false}
            href="/demo"
            className="inline-flex items-center rounded-chrome border border-obsidian/40 px-7 py-3 font-grotesk text-sm font-semibold uppercase tracking-[0.04em] text-obsidian transition-colors hover:border-obsidian focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-obsidian"
          >
            Book a demo
          </Link>
        </div>
      </div>
    </section>
  );
}
