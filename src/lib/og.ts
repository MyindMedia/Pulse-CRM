/* The shared Pulse social card (src/app/opengraph-image.tsx), for pages whose
   own openGraph object would otherwise carry no image. A page that sets
   `openGraph` replaces the layout's whole object, image included; pages with a
   segment-level opengraph-image file do not need this. */
export const SHARE_CARD_IMAGES = [
  {
    url: "/opengraph-image",
    width: 1200,
    height: 630,
    alt: "Pulse - the operating system for recording studios",
  },
];
