/** Date a split-sheet signature (or studio mark) is shown as, in the studio
 *  timezone when we have one, otherwise in the viewer's timezone. */
export function signedOn(ms: number, timeZone?: string | null) {
  const opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };
  if (timeZone) {
    try {
      return new Date(ms).toLocaleDateString(undefined, { ...opts, timeZone });
    } catch {
      // Unknown IANA zone: fall back to the viewer's timezone.
    }
  }
  return new Date(ms).toLocaleDateString(undefined, opts);
}
