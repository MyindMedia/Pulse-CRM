"use client";

import * as React from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@convex/_generated/api";
import { useCapabilities } from "@/lib/use-capabilities";

/* Sets the studio's timezone from the device's LOCATION the first time
   anyone with settings access loads the app - staff devices are at the
   studio, so their zone IS the studio's zone. Runs only while the org has
   no timezone; a cap denial (e.g. a plain staffer) fails silently and the
   next privileged load sets it.

   The server requires branding.edit for orgs.update. Front desk and the
   accountant do not hold it, so calling anyway logged CAPABILITY_DENIED in
   their console on every load (PR #220 note N1). The call is skipped unless
   the viewer holds branding.edit; capabilities still loading counts as no.
   Manual override lives in Settings > Workspace. */
export function TimezoneSync() {
  const org = useQuery(api.orgs.current);
  const update = useMutation(api.orgs.update);
  const { can, loaded } = useCapabilities();
  const mayEdit = loaded && can("branding.edit");
  const attempted = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!mayEdit) return;
    if (!org || org.timezone) return;
    if (attempted.current === org.orgId) return;
    attempted.current = org.orgId;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz) return;
    update({ timezone: tz }).catch(() => {
      /* viewer lacks settings access - a privileged load will set it */
    });
  }, [org, update, mayEdit]);

  return null;
}
