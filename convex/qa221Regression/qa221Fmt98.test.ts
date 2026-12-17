/* eslint-disable @typescript-eslint/no-explicit-any -- QA regression scripts kept as QA wrote them. */
// QA ONLY - NOT COMMITTED. Phone/email format matrix for scrubWalkInText.
import { it, expect } from "vitest";
import { scrubWalkInText } from "../lib/visitorContacts";
import { dump } from "./qa221Fixture";
it("formats", async () => {
  const out: any = {};
  const cases: Record<string, { phone: string; email?: string; texts: string[] }> = {
    "7digit 555-0177": { phone: "555-0177", email: "yara.walk@walkin-qa.test", texts: [
      "(555) 0177", "555 0177", "5550177", "(555)0177", "555.0177", "555-0177", "555 – 0177", "555 — 0177",
      "+1 555 0177", "1-555-0177", "+1 (555) 0177", "15550177", "1 555 0177", "+15550177",
      "555-01770", "9555-0177", "555 0177 ext 12", "555\u00a00177", "555/0177",
      "YARA.WALK@WALKIN-QA.TEST", "Yara.Walk@Walkin-QA.test", "https://x.test/?e=yara.walk%40walkin-qa.test", "mailto:yara.walk@walkin-qa.test",
      "https://x.test/yara.walk@walkin-qa.test/profile", "yara.walk+tag@walkin-qa.test",
    ] },
    "10digit 415-555-0142": { phone: "415-555-0142", email: "zelda.quill@walkin-qa.test", texts: [
      "(415) 555-0142", "415.555.0142", "415 555 0142", "4155550142", "+1 415 555 0142", "+1 (415) 555-0142", "1-415-555-0142", "+14155550142",
      "555-0142", "(555) 0142", "555 0142", "5550142", "555.0142", "415-555-01420", "94155550142",
      "(415)555-0142", "415-555 0142",
    ] },
  };
  for (const [k, c] of Object.entries(cases)) {
    out[k] = c.texts.map((t) => ({ in: t, out: scrubWalkInText(`before ${t} after`, { email: c.email, phone: c.phone } as never) }));
  }
  // over-scrub: real client note numbers that are NOT the client's phone
  const unrelated = [
    "Rita paid INV-0042, $1,555.00 at 10:30.", "Mix at 5:55 PM, deposit $150.", "Room 555 booked 0177 times? no", "Track 555 - take 0177",
    "Session 10:00-12:00, invoice INV-5550", "BPM 128, key Am", "paid 415.55 on 01/42?", "ref 4155550143",
  ];
  out["real client 10digit phone, unrelated numbers"] = unrelated.map((t) => ({ in: t, out: scrubWalkInText(t, { email: "rita.real@client-qa.test", phone: "415-555-0142" } as never) }));
  out["intern own text vs 7digit"] = ["Intern shift 5:55 to 7:00, INV-0042", "lunch $5.55", "555-0178", "5550-177"].map((t) => ({ in: t, out: scrubWalkInText(t, { email: "yara.walk@walkin-qa.test", phone: "555-0177" } as never) }));
  out["short phone (<7 digits) stored"] = ["ext 1234", "1234"].map((t) => ({ in: t, out: scrubWalkInText(t, { email: null, phone: "1234" } as never) }));
  await dump("fmt-98e0", out);
  expect(1).toBe(1);
});
