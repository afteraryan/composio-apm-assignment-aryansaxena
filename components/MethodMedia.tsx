"use client";
/**
 * The video of one method on the evidence page, and its key moments in a row that scrolls sideways. A moment's
 * picture opens the image viewer; "Play from here" plays the method's video from that moment, when it is known.
 * A link from a guide step ("?at=<ms>#proof-<n>") opens this block with the video at that moment, ready to play.
 */
import { useEffect, useRef } from "react";
import type { KeyMoment } from "@/lib/guide/evidence-methods";
import ImageLink from "./ImageViewer";

export default function MethodMedia({ slug, name, video, moments, anchor }: { slug: string; name: string; video: string | null; moments: KeyMoment[]; anchor?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || !anchor || location.hash !== `#${anchor}`) return;
    const at = Number(new URLSearchParams(location.search).get("at"));
    if (!Number.isFinite(at) || at <= 0) return;
    const seek = () => {
      v.currentTime = at / 1000;
    };
    if (v.readyState >= 1) seek();
    else v.addEventListener("loadedmetadata", seek, { once: true });
    v.scrollIntoView({ block: "center" });
    return () => v.removeEventListener("loadedmetadata", seek);
  }, [anchor]);
  const play = (atMs: number) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = atMs / 1000;
    void v.play().catch(() => {});
    v.scrollIntoView({ block: "nearest" });
  };
  return (
    <>
      {video && (
        <div className="mb-video">
          <video ref={ref} src={`/api/walkthrough/${slug}/${video}`} controls playsInline preload="metadata" aria-label={`Video of ${name}`} />
        </div>
      )}
      {moments.length > 0 && (
        <div className="mb-moments">
          <h4 className="mb-moments-h">Key moments</h4>
          <ol className="mb-row">
            {moments.map((m) => {
              const src = `/api/walkthrough/${slug}/${m.shot}`;
              const alt = `What our agent saw: ${m.key}`;
              return (
                <li key={m.id} className="mb-moment">
                  <ImageLink className="mb-pic" src={src} alt={alt} label={`Open the screenshot large: ${m.key}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={alt} loading="lazy" />
                  </ImageLink>
                  <p className="mb-cap">
                    <span className="tag mb-key">{m.key}</span>
                    {video && m.atMs !== null && (
                      <button type="button" className="mb-play" onClick={() => play(m.atMs!)}>
                        Play from here
                      </button>
                    )}
                  </p>
                  {m.note && <p className="mb-note">{m.note}</p>}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </>
  );
}
