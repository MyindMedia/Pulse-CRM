/* Critical first-paint CSS scoped to /sign-in (never touches layout.tsx or globals.css):
   - Eliminates dark-mode gray first frame (#08080a from frame 0).
   - Eliminates light-mode dark-photo flash (#f2f1ec and hides backdrop from frame 0).
   - Hides boot panels from frame 0 before stylesheet hydration under data-boot="play". */
export const CRITICAL_BOOT_CSS = `html,body{background:#08080a!important}html[data-theme="light"],html[data-theme="light"] body{background:#f2f1ec!important}html[data-theme="light"] [data-studio-backdrop]{display:none!important}html[data-boot="play"] [data-boot-panel]{visibility:hidden;opacity:0}`;

/* Pre-paint opt-in script for theme + dark-only photo preload + Monolith v3 HUD boot:
   - Resolves theme from localStorage["pulse-theme"] or prefers-color-scheme BEFORE first paint.
   - Preloads and sets --studio-bg-url ONLY in dark mode (viewport-matched, fetchpriority="high").
   - Never requests any studio photo in light mode.
   - Wraps sessionStorage.getItem in try/catch so data-boot is NEVER null (falls back to "play" or "reduced"). */
export const HUD_BOOT_SCRIPT = `(function(){var d=document.documentElement;var reduced=false;try{reduced=Boolean(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches);}catch(e){}try{var t=null;try{t=localStorage.getItem("pulse-theme");}catch(e){}if(t!=="light"&&t!=="dark"){t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}d.setAttribute("data-theme",t);if(t==="dark"){var bg=window.innerWidth>=861?"/assets/studio-bg-desktop.webp":"/assets/studio-bg-mobile.webp";d.style.setProperty("--studio-bg-url","url("+bg+")");var l=document.createElement("link");l.rel="preload";l.as="image";l.setAttribute("fetchpriority","high");l.href=bg;document.head.appendChild(l);}else{d.style.removeProperty("--studio-bg-url");}}catch(e){}var force=false;try{force=(location.search||"").indexOf("boot=play")!==-1;}catch(e){}var seen=false;try{seen=!force&&sessionStorage.getItem("pulse-signin-boot")==="1";}catch(e){seen=false;}if(reduced||seen){d.setAttribute("data-boot","reduced");}else{d.setAttribute("data-boot","play");try{sessionStorage.setItem("pulse-signin-boot","1");}catch(e){}}})();`;
