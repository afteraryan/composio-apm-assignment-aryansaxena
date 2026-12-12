"use client";
import { useEffect, useRef, useState } from "react";

/**
 * The provider's logo. Uses the icon the pipeline saved from the provider's own website (src);
 * without one, falls back to Simple Icons, then to the first letter. Until the image has loaded, the tile is a plain
 * shimmering block of the same size.
 */
export default function Logo({ slug, name, size = 40, src }: { slug: string; name: string; size?: number; src?: string | null }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    // The image may have loaded, or failed, before the page became interactive.
    const img = ref.current;
    if (img && img.complete) {
      if (img.naturalWidth === 0) setFailed(true);
      else setLoaded(true);
    }
  }, []);
  const style = { width: size, height: size };
  if (failed) {
    return (
      <span className="logo logo-fallback" style={style} aria-hidden="true">
        {name.charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      className={`logo${loaded ? "" : " is-loading"}`}
      style={style}
      src={src ?? `https://cdn.simpleicons.org/${encodeURIComponent(slug)}/000000`}
      alt=""
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
    />
  );
}
