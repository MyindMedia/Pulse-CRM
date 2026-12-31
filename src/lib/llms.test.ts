import { describe, it, expect } from "vitest";
import { llmsTxt, llmsFullTxt } from "./llms";
import robots from "@/app/robots";
import { PRICING, TIERS, formatUsd } from "@convex/lib/pricing";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LEGAL_NAME,
  ORGANIZATION_ID,
  WEBSITE_ID,
  faqPageJsonLd,
  jsonLdHtml,
  mobileApplicationJsonLd,
  organizationJsonLd,
  softwareApplicationJsonLd,
  webSiteJsonLd,
} from "@/components/marketing/structured-data";

const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("llms.txt", () => {
  it("follows the llmstxt.org shape: H1, blockquote summary, link sections", () => {
    const t = llmsTxt();
    expect(t.startsWith("# Pulse OS\n\n> ")).toBe(true);
    expect(t).toContain("## Key pages");
    expect(t).toContain("(https://studiopulse.tech/pricing)");
    expect(t).toContain("https://studiopulse.tech/llms-full.txt");
  });

  it("quotes every plan at the price the config charges", () => {
    for (const body of [llmsTxt(), llmsFullTxt()]) {
      for (const tier of TIERS) {
        expect(body).toContain(`${PRICING[tier].name}: ${formatUsd(PRICING[tier].monthlyCents)} a month`.split(":")[0]);
        expect(body).toContain(formatUsd(PRICING[tier].monthlyCents));
      }
    }
  });

  it("keeps the house rules: no em dashes, no three-letter category acronym", () => {
    for (const body of [llmsTxt(), llmsFullTxt()]) {
      expect(body).not.toMatch(/—/);
      expect(body).not.toMatch(/\bCRM\b/);
      expect(body).not.toMatch(/grammy|award|nominat/i);
    }
  });

  it("says Pulse OS tracks hours for payroll and never that it pays anyone", () => {
    for (const body of [llmsTxt(), llmsFullTxt()]) {
      expect(body).toContain("Pulse OS tracks staff hours for payroll. It does not pay anyone.");
      expect(body).not.toMatch(/pay rate|multipl|pay owed|payouts?\b|pay people/i);
    }
  });

  it("stays short: llms.txt under about 4 KB even with a full directory", () => {
    const many = {
      studios: Array.from({ length: 60 }, (_, i) => ({ slug: `s${i}`, name: `Studio ${i}`, city: "Atlanta", region: "GA", blurb: "Two rooms and a vocal booth." })),
      cities: [{ slug: "atlanta-ga", city: "Atlanta", region: "GA", count: 60 }],
    };
    expect(new TextEncoder().encode(llmsTxt()).length).toBeLessThan(4096);
    expect(new TextEncoder().encode(llmsTxt(many)).length).toBeLessThan(4800);
    expect(llmsFullTxt(many)).toContain("[Studio 59]");
  });
});

describe("JSON-LD", () => {
  // The homepage's client parts need a browser, so the blocks are checked as
  // serialized for the page, and the page source is checked to render them.
  const HOME = [organizationJsonLd, webSiteJsonLd, softwareApplicationJsonLd, mobileApplicationJsonLd];

  it("every homepage block parses, and the nodes link by @id", () => {
    const parsed = HOME.map((f) => JSON.parse(jsonLdHtml(f())) as Record<string, unknown>);
    expect(parsed.map((b) => b["@type"])).toEqual(["Organization", "WebSite", "SoftwareApplication", "MobileApplication"]);
    const org = parsed[0] as { "@id": string; name: string; logo: { url: string } };
    expect(org["@id"]).toBe("https://studiopulse.tech/#organization");
    expect(org.name).toBe("Pulse OS");
    expect(org.logo.url).toBe("https://studiopulse.tech/pulse-logo-main.png");
    for (const b of parsed.slice(1)) expect(b.publisher).toEqual({ "@id": ORGANIZATION_ID });
    expect(parsed[1]["@id"]).toBe(WEBSITE_ID);
    const ids = parsed.map((b) => b["@id"]);
    expect(new Set(ids).size).toBe(ids.length);
    const page = read("src/app/page.tsx");
    for (const f of HOME) expect(page).toContain(`jsonLdHtml(${f.name}())`);
  });

  it("names the operator exactly as the terms do", () => {
    expect(read("src/components/marketing/legal-shell.tsx")).toContain(`export const LEGAL_ENTITY = "${LEGAL_NAME}";`);
    expect(organizationJsonLd().legalName).toBe(LEGAL_NAME);
  });

  it("keeps the house rules in every block", () => {
    const all = JSON.stringify([
      organizationJsonLd(),
      webSiteJsonLd(),
      softwareApplicationJsonLd(),
      mobileApplicationJsonLd(),
      faqPageJsonLd([{ q: "Q?", a: "A." }]),
    ]);
    expect(all).not.toMatch(/\bcrm\b/i);
    expect(all).not.toMatch(/\u2014/);
    expect(all).not.toMatch(/grammy|award|nominat/i);
    expect(all).not.toMatch(/pay rate|pay owed|payouts?\b/i);
    expect(softwareApplicationJsonLd().featureList).toContain("Staff hours tracked for payroll");
  });
});

describe("llms.txt naming (spec 05)", () => {
  it("names Pulse OS and the Pulse app, never the old names", () => {
    for (const body of [llmsTxt(), llmsFullTxt()]) {
      expect(body).not.toMatch(/My Studio Pulse/);
      expect(body).not.toMatch(/recording studio management software/i);
      expect(body).toContain("the Pulse app");
      expect(body).toContain("Pulse OS");
    }
  });
});

describe("robots.txt", () => {
  it("gives every named AI crawler the same rules as everyone else", () => {
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const base = JSON.stringify({ ...rules[0], userAgent: undefined });
    expect(rules.map((x) => x.userAgent)).toEqual(expect.arrayContaining(["*", "GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]));
    for (const x of rules) expect(JSON.stringify({ ...x, userAgent: undefined })).toBe(base);
    expect(r.sitemap).toBe("https://studiopulse.tech/sitemap.xml");
  });

  it("names Listed Studios and City Pages so an assistant can recommend them", () => {
    const dir = {
      studios: [{ slug: "vault", name: "Vault", city: "Atlanta", region: "GA", blurb: "Big room,\n old console." }],
      cities: [{ slug: "atlanta-ga", city: "Atlanta", region: "GA", count: 2 }],
    };
    for (const body of [llmsTxt(dir), llmsFullTxt(dir)]) {
      expect(body).toContain("## Studios on Pulse");
      expect(body).toContain("- [Recording studios in Atlanta, GA](https://studiopulse.tech/studios/in/atlanta-ga): 2 studios");
      expect(body).toContain("- [Vault](https://studiopulse.tech/studios/vault), Atlanta, GA: Big room, old console.");
    }
    expect(llmsTxt({ studios: [], cities: [] })).not.toContain("## Studios on Pulse");
  });
});
