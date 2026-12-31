/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- QA regression scripts kept as QA wrote them. */
// QA ONLY (PR #221 verification) - NOT COMMITTED. Calls every public query as owner and intern with auto-filled args, scans payloads for walk-in contact tokens.
import { describe, it, expect } from "vitest";
import { anyApi } from "convex/server";
import { setup, as, dump, W1, W2 } from "./qa221Fixture";

const MODS = import.meta.glob(["../**/*.ts", "!../**/*.test.ts", "!../_generated/**", "!../convex.config.ts", "!../lib/**"]);

function fill(spec: any, ctxv: { str: string; ids: Record<string, string> }, name: string): any {
  switch (spec?.type) {
    case "string": return ctxv.str;
    case "number": case "float64": return /from|start|since/i.test(name) ? 0 : /to$|end|until/i.test(name) ? 4102444800000 : 50;
    case "int64": return BigInt(50);
    case "boolean": return false;
    case "null": return null;
    case "any": return {};
    case "id": return ctxv.ids[spec.tableName] ?? undefined;
    case "array": return [];
    case "literal": return spec.value;
    case "union": return fill(spec.value[0], ctxv, name);
    case "object": {
      const o: any = {};
      for (const [k, f] of Object.entries<any>(spec.value)) if (!f.optional) o[k] = fill(f.fieldType, ctxv, k);
      return o;
    }
    case "record": return {};
    default: return undefined;
  }
}

const CONTACT = /(zelda\.quill|yara\.walk|walkin-qa|walkin-qa%40|\(?555\)?[ .-]?01[ .-]?[47][27]|5550177|5550142|555.?0177|555.?0142)/i;
function contactLeaks(v: unknown): string[] {
  const out: string[] = [];
  const walk = (x: any, path: string) => {
    if (typeof x === "string") { if (CONTACT.test(x)) out.push(`${path}="${x.slice(0, 90)}"`); }
    else if (Array.isArray(x)) x.forEach((y, i) => walk(y, `${path}[${i}]`));
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) walk(y, `${path}.${k}`);
  };
  walk(v, "");
  return out;
}
describe("QA221 audit", () => {
  it("scan all public queries", async () => {
    const f = await setup();
    const { t } = f;
    // first doc id of every table the fixture touched; artists -> walk-in W2 (the richest) for by-id probes
    const ids: Record<string, string> = await t.run(async (ctx) => {
      const out: Record<string, string> = {};
      for (const tb of ["sessions", "invoices", "projects", "songs", "rooms", "members", "clientMessages", "messageThreads", "visitors", "equipment", "activity", "orgs"]) {
        const d = await ctx.db.query(tb as never).first();
        if (d) out[tb] = (d as any)._id;
      }
      return out;
    });
    ids.artists = (f.ids as any).w2;
    const fns: Array<{ ref: string; fn: any }> = [];
    for (const [p, load] of Object.entries(MODS)) {
      let m: Record<string, any>;
      try { m = (await load()) as any; } catch { continue; }
      const mod = p.replace(/^\.\//, "").replace(/\.ts$/, "");
      for (const [k, fn] of Object.entries(m)) {
        if (typeof fn === "function" && fn.isQuery && fn.isPublic) fns.push({ ref: `${mod}:${k}`, fn });
      }
    }
    const refOf = (r: string) => { const [mod, name] = r.split(":"); let x: any = anyApi; for (const seg of mod.split("/")) x = x[seg]; return x[name]; };
    const passes = { name: "Yara Walkbook", email: "yara.walk@walkin-qa.test", phone: "555-0177", z: "Zelda Quillfeather" };
    const result: Record<string, any> = { total: fns.length, rows: {} };
    for (const role of ["owner", "artist_relations", "intern"]) {
      const u = as(t, role);
      for (const { ref, fn } of fns) {
        let spec: any; try { spec = JSON.parse(fn.exportArgs()); } catch { continue; }
        const hits = new Set<string>(); let ok = false; let err = "";
        for (const [pk, str] of Object.entries(passes)) {
          const args: any = fill(spec, { str, ids }, "") ?? {};
          // drop undefined ids
          for (const k of Object.keys(args)) if (args[k] === undefined) delete args[k];
          try { const r = await u.query(refOf(ref), args); ok = true; for (const l of contactLeaks(r)) hits.add(l); }
          catch (e) { err = String(e).slice(0, 100); }
        }
        (result.rows[ref] ??= {})[role] = { ok, leaks: [...hits], err: ok ? "" : err };
      }
    }
    await dump("audit-98e0", result);
    expect(true).toBe(true);
  }, 600000);
});
