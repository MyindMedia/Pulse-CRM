import { roomPhotoSources } from "@/lib/room-photo";

/* An <img> for a room photo that serves the resized AVIF/WebP copies for the
   seeded demo rooms and the original URL for everything else. Server-safe. */
export function RoomPhoto({
  src,
  alt,
  className,
  sizes,
  loading,
  fetchPriority,
  onError,
}: {
  src: string;
  alt: string;
  className?: string;
  sizes?: string;
  loading?: "lazy" | "eager";
  fetchPriority?: "high" | "low" | "auto";
  onError?: React.ReactEventHandler<HTMLImageElement>;
}) {
  const p = roomPhotoSources(src);
  if (!p.avifSrcSet) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={p.src} alt={alt} className={className} loading={loading} fetchPriority={fetchPriority} decoding="async" onError={onError} />
    );
  }
  return (
    <picture style={{ display: "contents" }}>
      <source type="image/avif" srcSet={p.avifSrcSet} sizes={sizes} />
      <source type="image/webp" srcSet={p.webpSrcSet} sizes={sizes} />
      <img
        src={p.src}
        srcSet={p.webpSrcSet}
        sizes={sizes}
        alt={alt}
        width={p.width}
        height={p.height}
        className={className}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding="async"
        onError={onError}
      />
    </picture>
  );
}
