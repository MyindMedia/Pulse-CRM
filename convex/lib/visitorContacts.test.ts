import { describe, it, expect } from "vitest";
import {
  WALK_IN_SOURCE,
  canSeeWalkInContacts,
  excludeWalkInContacts,
  isWalkInClient,
} from "./visitorContacts";

describe("walk-in contact helpers", () => {
  it("treats only the first-touch visitor_qr source as a walk-in client", () => {
    expect(isWalkInClient({ source: WALK_IN_SOURCE })).toBe(true);
    expect(isWalkInClient({ source: "web_booking" })).toBe(false);
    expect(isWalkInClient({ source: undefined })).toBe(false);
    expect(isWalkInClient({})).toBe(false);
  });

  it("lets every role with visitors.read through, and not the intern", () => {
    expect(canSeeWalkInContacts(new Set(["visitors.read", "artists.read"]))).toBe(true);
    expect(canSeeWalkInContacts(new Set(["artists.read"]))).toBe(false);
    expect(canSeeWalkInContacts(new Set())).toBe(false);
  });

  it("drops walk-in rows only when the caller lacks visitors.read", () => {
    const walkIn = { name: "Ray Walkin", source: "visitor_qr" };
    const booked = { name: "Sky", source: "web_booking" };
    const tagged = { name: "Booked", source: "web_booking" };
    const rows = [walkIn, booked, tagged];

    expect(excludeWalkInContacts(rows, new Set(["visitors.read"]))).toEqual(rows);
    expect(excludeWalkInContacts(rows, new Set(["artists.read"]))).toEqual([booked, tagged]);
  });
});
