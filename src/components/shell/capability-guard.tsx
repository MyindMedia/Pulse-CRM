"use client";

import * as React from "react";
import { Lock } from "lucide-react";
import { PulseLoader } from "@/components/brand/pulse-loader";
import { useCapabilities } from "@/lib/use-capabilities";

/**
 * Gate a whole page behind a capability. Renders a spinner while caps load, a
 * friendly "no access" panel if the viewer's role lacks `cap`, otherwise the
 * children. This is the UX twin of the server guard - the queries on the page
 * already enforce the same capability, so this just avoids a wall of errors for
 * a role that shouldn't be here.
 */
export function CapabilityGuard({
  cap,
  title = "You don't have access to this",
  description = "This area is limited to studio leadership. If you need access, ask an owner or manager to update your role.",
  children,
}: {
  cap: string;
  title?: string;
  description?: string;
  children: React.ReactNode;
}) {
  const { can, loaded } = useCapabilities();

  if (!loaded) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <PulseLoader variant="compact" message="Loading" />
      </div>
    );
  }

  if (!can(cap)) {
    return (
      <div className="grid min-h-[50vh] place-items-center px-4 text-center">
        <div className="max-w-sm space-y-3">
          <span className="mx-auto grid size-12 place-items-center rounded-lg border border-graphite/60 bg-coal-2 text-steel">
            <Lock className="size-5" />
          </span>
          <h1 className="font-grotesk text-lg font-semibold text-bone">{title}</h1>
          <p className="text-sm text-steel">{description}</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
