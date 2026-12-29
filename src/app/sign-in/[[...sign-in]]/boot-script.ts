/* Critical first-paint CSS scoped to /sign-in (never touches layout.tsx or globals.css):
   - Eliminates dark-mode gray first frame (#08080a from frame 0).
   - Eliminates light-mode dark-photo flash (#f2f1ec and hides backdrop from frame 0). */
export const CRITICAL_BOOT_CSS = `html,body{background:#08080a!important}html[data-theme="light"],html[data-theme="light"] body{background:#f2f1ec!important}html[data-theme="light"] [data-studio-backdrop]{display:none!important}`;

/* Pre-paint opt-in script for theme + dark-only photo preload + Monolith v3 HUD boot:
   - Resolves theme from localStorage["pulse-theme"] or prefers-color-scheme BEFORE first paint.
   - Preloads and sets --studio-bg-url ONLY in dark mode (viewport-matched, fetchpriority="high").
   - Never requests any studio photo in light mode.
   - Sets data-boot="play" once per session (sessionStorage["pulse-signin-boot"]) or "reduced". */
export const HUD_BOOT_SCRIPT = `(function(){try{var d=document.documentElement;var t=null;try{t=localStorage.getItem("pulse-theme");}catch(e){}if(t!=="light"&&t!=="dark"){t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}d.setAttribute("data-theme",t);if(t==="dark"){var bg=window.innerWidth>=861?"/assets/studio-bg-desktop.webp":"/assets/studio-bg-mobile.webp";d.style.setProperty("--studio-bg-url","url("+bg+")");var l=document.createElement("link");l.rel="preload";l.as="image";l.setAttribute("fetchpriority","high");l.href=bg;document.head.appendChild(l);}else{d.style.removeProperty("--studio-bg-url");}var q=location.search||"";var force=q.indexOf("boot=play")!==-1;var reduced=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;var seen=!force&&sessionStorage.getItem("pulse-signin-boot")==="1";if(reduced||seen){d.setAttribute("data-boot","reduced");}else{d.setAttribute("data-boot","play");try{sessionStorage.setItem("pulse-signin-boot","1");}catch(e){}}}catch(e){}})();`;
