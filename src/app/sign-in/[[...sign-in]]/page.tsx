import { SignInClient } from "./sign-in-client";

/* Pre-paint opt-in script for the Monolith v3 HUD boot sequence.
   Runs synchronously before first paint on /sign-in only (not layout.tsx).
   - With no JS, data-boot is absent and everything renders visible at frame 0.
   - Reduced motion or repeat visits in the same session get data-boot="reduced" (160ms linear fade).
   - First visit in a session (or ?boot=play) gets data-boot="play" and sets sessionStorage["pulse-signin-boot"]. */
const HUD_BOOT_SCRIPT = `(function(){try{var d=document.documentElement;var q=location.search||"";var force=q.indexOf("boot=play")!==-1;var reduced=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;var seen=!force&&sessionStorage.getItem("pulse-signin-boot")==="1";if(reduced||seen){d.setAttribute("data-boot","reduced");}else{d.setAttribute("data-boot","play");try{sessionStorage.setItem("pulse-signin-boot","1");}catch(e){}}}catch(e){}})();`;

export default function SignInPage() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: HUD_BOOT_SCRIPT }} />
      <SignInClient />
    </>
  );
}
