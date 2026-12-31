import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import {
  Inter,
  JetBrains_Mono,
  Instrument_Serif,
  Plus_Jakarta_Sans,
  Anton,
  IBM_Plex_Mono,
  Archivo,
} from "next/font/google";
import { ConvexClientProvider } from "@/components/providers/convex-client-provider";
import { NativeShellBridge } from "@/components/shell/native-shell-bridge";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isSatelliteHost } from "@/lib/clerk-domains";
import { Toaster } from "sonner";
import "./globals.css";
// The hardware UI layer (pulse-ui-kit); scoped to the app shell by .pulse-hw.
import "./hardware.css";
// iOS Glass skin (orgs.uiStyle = "glass"); inert until data-ui-style="glass" is set on <html>.
import "./glass.css";
import { fromPriceLabel } from "@/components/marketing/pricing-tiers";
import { IS_STAGING } from "@/lib/deploy-env";
import { StagingBadge } from "@/components/shell/staging-badge";
import { auth } from "@clerk/nextjs/server";
import { bootThemeScript } from "@/lib/boot-cache";
import { BootUserProvider } from "@/lib/boot-user";

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

/* Who is signed in, for the boot cache (src/lib/boot-cache.ts): the cached
   first-paint theme and dashboard are chosen per person. The middleware has
   already verified this request's Clerk session, so auth() answers from it
   without a network call. Demo mode (no Clerk) has one viewer, "demo". */
async function bootUserId(): Promise<string | null> {
  if (!CLERK_ENABLED) return "demo";
  try {
    const { userId } = await auth();
    return userId ?? null;
  } catch {
    return null;
  }
}

/* Font preloads (spec 01). Every family below is attached to <html>, and Next
   preloads each one on every page. On the signed-out marketing pages that was
   nine high-priority woff2 files (~210 KB) racing the hero image for
   bandwidth. Only the faces the first screen needs keep their preload: Inter
   (body) and Anton (the hero headline). The rest set `preload: false`: they
   are still declared and still load, with display swap, the moment something
   on the page actually uses them, so the app shell (Archivo, JetBrains Mono,
   IBM Plex Mono) and the below-fold marquee (Instrument Serif) are unchanged
   apart from no longer being fetched ahead of time on pages that never use
   them. */
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains-mono", display: "swap", preload: false });
// Archivo (400 to 800) is the hardware UI face; see src/app/hardware.css.
const archivo = Archivo({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-archivo",
  display: "swap",
  preload: false,
});
const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: "italic",
  variable: "--font-instrument-serif",
  display: "swap",
  preload: false,
});
const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-plus-jakarta",
  display: "swap",
  preload: false,
});
// Chrome redesign: Anton = monolithic display face (ABC Gravity substitute),
// IBM Plex Mono = system metadata voice.
const anton = Anton({ subsets: ["latin"], weight: "400", variable: "--font-anton", display: "swap" });
const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-ibm-plex-mono",
  display: "swap",
  preload: false,
});

const SITE_URL = "https://studiopulse.tech";
const SITE_TITLE = "Pulse OS and the Pulse app for recording studios";
// What a shared link says. The page <title> stays keyword-shaped for search;
// the social card leads with the category line instead, and every shared link
// resolves to studiopulse.tech.
const SHARE_TITLE = "Pulse OS and the Pulse app. The studio operating system.";
// The entry price is derived, so a search result can never quote a number the
// pricing section stopped charging. It sat at "$49/mo" for months after the
// ladder moved.
const SITE_DESCRIPTION =
  "Pulse OS is the studio operating system for recording and music studios, with the Pulse app for iPhone. Online booking with deposits to your own Stripe (Pulse takes no cut), staff scheduling, inventory, song splits and rights, and invoicing, all in one place. Founding offer: " +
  `${fromPriceLabel()}.`;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // Staging is a public URL full of test data: keep it out of search.
  ...(IS_STAGING ? { robots: { index: false, follow: false } } : {}),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
  applicationName: "Pulse OS",
  // Installable-to-home-screen support on iOS (Next auto-links app/manifest.ts).
  appleWebApp: { capable: true, title: "Pulse OS", statusBarStyle: "black-translucent" },
  icons: { apple: "/apple-touch-icon.png" },
  authors: [{ name: "Pulse" }],
  openGraph: {
    type: "website",
    siteName: "Pulse OS",
    url: SITE_URL,
    title: SHARE_TITLE,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: SHARE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

export const viewport: Viewport = {
  themeColor: "#08080a",
  width: "device-width",
  initialScale: 1,
  // One locked size on mobile: no pinch/double-tap zoom, no input-focus
  // auto-zoom - the app always renders at device width like a native screen.
  // (Safari-the-browser can still accessibility-override pinch; the installed
  // PWA honors the lock fully. touch-action in globals.css kills double-tap.)
  maximumScale: 1,
  userScalable: false,
  // Draw edge-to-edge in standalone/notched iOS; safe-area insets are handled
  // where it matters (the mobile tab bar pads env(safe-area-inset-bottom)).
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  /*
   * Clerk multi-domain: the satellite decision MUST be made server-side, per
   * request. ClerkJS's <script> tag is SSR-rendered with the provider's
   * config baked into data- attributes; a client-only window.location check
   * leaves the satellite with primary-domain config and
   * ClerkJS dies with "Missing domain and proxyUrl". Reading the Host header
   * makes routes render dynamically - acceptable: the landing page already
   * is, and everything else is an auth-gated client-data app.
   */
  const host = (await headers()).get("host") ?? "";
  const isSatellite = isSatelliteHost(host);
  const bootUser = await bootUserId();
  const bootScript = bootThemeScript(bootUser);
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${archivo.variable} ${jetbrainsMono.variable} ${instrumentSerif.variable} ${plusJakarta.variable} ${anton.variable} ${ibmPlexMono.variable} h-full`}
    >
      {/* Same guard the html element already carries. Browser extensions
          write attributes onto body before React hydrates - `isolation:
          isolate` is a common one - and React then reports a mismatch for
          markup this app never rendered. */}
      <body className="min-h-full antialiased" suppressHydrationWarning>
        {/* Marketing meta font, deferred (spec 01: <=2 high-priority fonts).
            IBM Plex Mono (chrome-meta / font-meta, used by the nav and hero
            labels) is not preloaded, but the browser still fetched its two
            latin faces at VeryHigh priority during first paint. On the
            public marketing pages, --font-meta starts as the monospace
            fallback. After load, in idle time, the script fetches those two
            faces with fetch priority "low" and registers them with FontFace,
            then data-meta-font="plex" switches the labels over.
            App, booking and auth routes are untouched, and without JS the
            attribute is never set, so Plex loads as before. Keep the path list in
            step with isMarketingPath in src/lib/marketing-routes.ts (#218). */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var p=location.pathname;if(p.length>1&&p.charAt(p.length-1)==='/')p=p.slice(0,-1);var ex=['/','/pricing','/mobile','/support','/privacy','/terms','/vs'];if(ex.indexOf(p)<0&&p!=='/studios'&&p.indexOf('/studios/')!==0)return;var d=document.documentElement;d.setAttribute('data-meta-font','defer');var done=function(){d.setAttribute('data-meta-font','plex');};var go=function(){if(!window.FontFace||!window.fetch){done();return;}var jobs=[];for(var i=0;i<document.styleSheets.length;i++){var ss=document.styleSheets[i],rules;try{rules=ss.cssRules;}catch(e){continue;}for(var j=0;j<rules.length;j++){var r=rules[j];if(!r.style||r.type!==5||r.style.getPropertyValue('font-family').replace(/[\"']/g,'')!=='IBM Plex Mono')continue;var w=r.style.getPropertyValue('font-weight');if(w!=='400'&&w!=='500')continue;var ur=r.style.getPropertyValue('unicode-range');if(ur&&ur.indexOf('U+0-FF')<0)continue;var src=r.style.getPropertyValue('src'),u=/url\\(([\"']?)([^\"')]+)\\1\\)/.exec(src);if(!u)continue;(function(href,weight,range){jobs.push(fetch(new URL(href,ss.href||location.href).href,{priority:'low'}).then(function(res){return res.arrayBuffer();}).then(function(buf){var desc={weight:weight,style:'normal',display:'swap'};if(range)desc.unicodeRange=range;var ff=new FontFace('IBM Plex Mono',buf,desc);document.fonts.add(ff);return ff.load();}));})(u[2],w,ur);}}if(!jobs.length){done();return;}Promise.all(jobs).then(done,done);};var arm=function(){var t=function(){setTimeout(go,1500);};if(window.requestIdleCallback)requestIdleCallback(t,{timeout:4000});else t();};if(document.readyState==='complete')arm();else window.addEventListener('load',arm,{once:true});}catch(e){document.documentElement.setAttribute('data-meta-font','plex');}})();"
          }}
        />
        {/* No-flash theme: set data-theme before paint. Dark is the default;
            only a saved choice ("light"/"dark") overrides it. The toggle updates
            it at runtime. */}
        {/* Deploy-skew self-heal: with frequent deploys, an open tab's next
            navigation can request old chunk hashes that no longer exist
            (ChunkLoadError / failed dynamic import / React #310) and Chrome
            shows "This page couldn't load". Catch those failures and recover
            with ONE automatic reload (sessionStorage-guarded so it can never
            loop). Same pattern proven on the Overwatch app. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){var K='pulse-heal-at';function heal(){try{var l=+sessionStorage.getItem(K)||0;if(Date.now()-l<30000)return;sessionStorage.setItem(K,String(Date.now()));location.reload();}catch(e){}}" +
              "addEventListener('error',function(e){var t=e.target;if(t&&(t.tagName==='SCRIPT'||t.tagName==='LINK')&&String(t.src||t.href||'').indexOf('/_next/')!==-1)heal();},true);" +
              "addEventListener('unhandledrejection',function(e){var m=String((e.reason&&e.reason.message)||e.reason||'');if(/ChunkLoadError|Loading chunk|dynamically imported module|Importing a module script failed|Minified React error #310/.test(m))heal();});})();",
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var t=localStorage.getItem('pulse-theme');document.documentElement.dataset.theme=(t==='light'||t==='dark')?t:'dark';}catch(e){document.documentElement.dataset.theme='dark';}})();",
          }}
        />
        {/* First paint in the studio's own colors on app routes: this
            person's cached theme (brand, white-label, Hardware or Glass),
            applied before the shell below is painted. Public pages are
            skipped inside the script. */}
        {bootScript && <script dangerouslySetInnerHTML={{ __html: bootScript }} />}
        {/* Tooltips live at the root, not just inside the app shell, so the
            public surfaces (booking, kiosk, portal) can label their icon
            controls too. */}
        <TooltipProvider delayDuration={300}>
          <BootUserProvider userId={bootUser}>
          <ConvexClientProvider isSatellite={isSatellite}>
            {/* Turns pulse:// links into navigation inside the macOS/iOS app. A
                no-op in a browser (src/lib/shell.ts). */}
            <NativeShellBridge />
            <StagingBadge />
            {children}
          </ConvexClientProvider>
          </BootUserProvider>
        </TooltipProvider>
        <Toaster
          theme="dark"
          position="bottom-right"
          toastOptions={{
            style: {
              background: "var(--color-coal-2)",
              border: "1px solid var(--color-hairline-2)",
              color: "var(--color-bone)",
              borderRadius: "12px",
              fontFamily: "var(--font-sans)",
            },
          }}
        />
      </body>
    </html>
  );
}
