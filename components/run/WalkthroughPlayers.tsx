"use client";
/**
 * The body of the walkthrough agent's row: one card per method ("Method 1", "Method 2"), in order. A live walkthrough
 * shows the three methods code always runs from the start; a card not started says "Waiting", the one being worked on
 * says "Working", and once the walkthrough is done each card ends with its one status chip, from methodStatuses(guide).
 * When the run fails during the walkthrough, the method it was on says "Stopped" with the reason, and the ones not
 * started say "Not started".
 *
 * A browser method's card shows a video area (the live browser while it runs, then its video), then a row of its
 * screenshots with a caption under each, then a short list of the calls with no screenshot (pages read, requests
 * sent), one plain line each. Create by code shows what our code asked and what came back.
 *
 * In the walkthrough view (`fixed`) one method is shown at a time, always open: the view's method list is the only switch.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import ImageLink from "@/components/ImageViewer";
import MethodStatusTag from "@/components/MethodStatusTag";
import { MethodIcon } from "@/components/SideIcons";
import { PLAYERS } from "@/lib/guide/walkthrough";
import { fmt } from "@/lib/run-view/model";
import type { WalkFrame, WalkMedia, WalkPlayer as Method, WalkView } from "@/lib/run-view/walkthrough";
import { onTick, reducedMotion, setText } from "./clock";
import { Mark } from "./RunIcons";

type Fresh = (seq: number) => boolean;

/**
 * `first`: the number of the first method shown (the walkthrough view shows one method at a time).
 * `onExpand`: when given, each method has an expand icon that opens it in the walkthrough view.
 * `fixed`: the methods are always open, with no chevron and nothing to fold (the walkthrough view).
 */
export function WalkthroughBody({ view, slug, fresh, first = 1, onExpand, fixed = false }: { view: WalkView; slug: string | null; fresh: Fresh; first?: number; onExpand?: (index: number) => void; fixed?: boolean }) {
  const live = view.state === "live";
  const over = view.state === "done" || view.state === "failed";
  return (
    <div className="wk-body">
      {view.players.map((m, i) => (
        <MethodCard key={m.id} m={m} n={first + i} slug={slug} fresh={fresh} live={live} over={over} reason={view.reason} fixed={fixed} onExpand={onExpand ? () => onExpand(first - 1 + i) : undefined} />
      ))}
    </div>
  );
}

/**
 * While the walkthrough runs, a card opens when its method starts and stays open after the agent moves on, so the
 * sidebar's layout does not change under the viewer (Aryan, 13 December 2026). When the whole walkthrough is over, the
 * methods that worked stay open and the rest fold; on a failed run the stopped method opens too. Each time that rule
 * changes its answer it applies again; between those times the card stays as the viewer left it.
 */
function MethodCard({ m, n, slug, fresh, live, over, reason, fixed, onExpand }: { m: Method; n: number; slug: string | null; fresh: Fresh; live: boolean; over: boolean; reason: string | null; fixed: boolean; onExpand?: () => void }) {
  // A "worked" chip that first appears while the page is open pops once.
  const pop = m.status?.status === "worked" && m.popSeq !== null && fresh(m.popSeq);
  const byCode = m.id === PLAYERS.create_by_code;
  const src = (file: string | null) => (file && slug ? `/api/walkthrough/${encodeURIComponent(slug)}/${file}` : null);
  const ruleOpen = over ? m.status?.status === "worked" || m.stopped : m.phase !== "waiting";
  const [open, setOpen] = useState(ruleOpen);
  const [lastRule, setLastRule] = useState(ruleOpen);
  if (lastRule !== ruleOpen) {
    setLastRule(ruleOpen);
    setOpen(ruleOpen);
  }
  const head = (
    <h3 className="wk-mh">
      {m.phase !== "waiting" && !fixed && <span className="step-chev" aria-hidden="true" />}
      <span className="wk-mn">Method {n}</span>
      <span className="wk-sep" aria-hidden="true">
        ·
      </span>
      <MethodIcon method={m.id} />
      <span className="wk-mt">{m.title}</span>
      {m.status ? (
        <MethodStatusTag status={m.status} pop={pop} plain />
      ) : m.stopped ? (
        <MethodStatusTag status={{ status: "failed", label: "Stopped" }} plain />
      ) : m.phase === "waiting" && over ? (
        <MethodStatusTag status={{ status: "neutral", label: "Not started" }} plain />
      ) : m.phase === "working" && live ? (
        <span className="wk-state is-working" title="Working" role="img" aria-label="Working">
          <i aria-hidden="true" />
        </span>
      ) : m.phase === "waiting" ? (
        <span className="wk-state is-waiting" title="Waiting" role="img" aria-label="Waiting">
          <i aria-hidden="true" />
        </span>
      ) : null}
      {onExpand && m.phase !== "waiting" && (
        <button
          type="button"
          className="wk-expand"
          aria-label={`Open ${m.title} in the walkthrough view`}
          title="Expand"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onExpand();
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M9.5 2.5h4v4M13.5 2.5l-5 5M6.5 13.5h-4v-4M2.5 13.5l5-5" />
          </svg>
        </button>
      )}
    </h3>
  );
  // A method not started yet has nothing to open: a skeleton shows where its pictures will come, while the walkthrough runs.
  if (m.phase === "waiting")
    return (
      <section className={`wk-method is-${m.phase}`} aria-label={`Method ${n}: ${m.title}, not started yet`}>
        {head}
        {live && (
          <div className="wk-skel" aria-hidden="true">
            <i />
            <i />
          </div>
        )}
      </section>
    );
  const shots = m.frames.filter((f) => f.shot);
  // Code's registration request is shown as its own block at the top of the card it belongs to, so its answer (often
  // the method's one success) is the first thing a reader sees (Aryan, 13 December 2026); it is not one more line.
  const code = m.frames.filter((f) => f.byCode);
  const lines = m.frames.filter((f) => !f.shot && f.line && !f.byCode);
  const body = (
    <>
      {m.stopped && reason && <p className="wk-reason">{reason}</p>}
      {byCode ? (
        <CodeFrames frames={m.frames} fresh={fresh} />
      ) : (
        <>
          {code.length > 0 && <CodeFrames frames={code} fresh={fresh} />}
          {m.media && <VideoArea media={m.media} title={m.title} src={src} fresh={fresh} />}
          {m.media && onExpand && !fixed && (
            <button type="button" className="wk-large" onClick={onExpand}>
              Watch it large
            </button>
          )}
          {shots.length > 0 ? (
            <ShotRow frames={shots} title={m.title} src={src} fresh={fresh} live={live} />
          ) : m.phase === "working" && !m.media && lines.length === 0 ? (
            <p className="wk-empty">No screenshots yet</p>
          ) : null}
          {lines.length > 0 && <CallLines frames={lines} title={m.title} fresh={fresh} />}
        </>
      )}
    </>
  );
  // In the walkthrough view the method is always open: the view's method list is the only switch.
  if (fixed)
    return (
      <section className={`wk-method is-${m.phase} is-fixed`} aria-label={`Method ${n}: ${m.title}`}>
        {head}
        {body}
      </section>
    );
  return (
    <details
      className={`wk-method is-${m.phase}`}
      aria-label={`Method ${n}: ${m.title}`}
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="wk-sum">{head}</summary>
      {body}
    </details>
  );
}

// ---------------------------------------------------------------------------
// Video area: the live browser, then "Making the video", then the video.

function VideoArea({ media, title, src, fresh }: { media: WalkMedia; title: string; src: (file: string | null) => string | null; fresh: Fresh }) {
  if (media.kind === "live") return <LiveView url={media.url} since={media.since} title={title} />;
  if (media.kind === "novideo")
    return (
      <div className="wk-video wk-video-none">
        <span className="wk-proc wk-none">No video: this method only read pages and sent requests</span>
      </div>
    );
  if (media.kind === "later") {
    const shot = src(media.shot);
    return (
      <div className="wk-video wk-video-later" role="status" aria-label={`Processing the video of ${title}`}>
        {shot && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shot} alt="" />
        )}
        <span className="wk-proc">
          <span className="wk-spin" aria-hidden="true" />
          Processing video
        </span>
      </div>
    );
  }
  if (media.kind === "replay") {
    const url = src(media.file);
    return url ? <ReplayLive url={url} since={media.since} title={title} /> : null;
  }
  if (media.kind === "making") return <MakingVideo since={media.since} />;
  if (media.kind === "video") {
    const url = media.url ?? src(media.file);
    if (!url) return null;
    return <VideoPlayer key={url} url={url} title={title} play={media.seq > 0 && fresh(media.seq)} />;
  }
  const shot = src(media.shot);
  if (media.kind === "stopped")
    return shot ? (
      <ImageLink className="wk-video wk-video-shot" src={shot} alt={`The last screenshot of ${title}`} label={`Open the last screenshot of ${title} large`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shot} alt={`The last screenshot of ${title}`} />
        <span className="wk-badge">Last screenshot</span>
      </ImageLink>
    ) : null;
  return (
    <div className="wk-video-failed">
      {shot ? (
        <ImageLink className="wk-video wk-video-shot" src={shot} alt={`The last screenshot of ${title}`} label={`Open the last screenshot of ${title} large`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot} alt={`The last screenshot of ${title}`} />
        </ImageLink>
      ) : null}
      <p className="wk-video-note">The video could not be made.</p>
    </div>
  );
}

/** After this long, "Making the video" adds that it is taking longer than usual. */
const SLOW_VIDEO_S = 90;

/** The wait for the video, with the time since the stream ended; after 90 seconds it says the wait is long. */
function MakingVideo({ since }: { since: number }) {
  const time = useRef<HTMLSpanElement>(null);
  const [slow, setSlow] = useState(false);
  const slowNow = useRef(false);
  useEffect(
    () =>
      onTick(({ t }) => {
        setText(time.current, fmt(t - since));
        const s = t - since >= SLOW_VIDEO_S;
        if (s !== slowNow.current) {
          slowNow.current = s;
          setSlow(s);
        }
      }),
    [since],
  );
  return (
    <div className="wk-video wk-video-wait wk-video-full" role="status">
      <span className="wk-making">
        <Mark state="live" />
        Making the video
        <span ref={time} className="wk-video-sub wk-making-t" aria-hidden="true">
          0:00
        </span>
      </span>
      {slow && <span className="wk-video-sub">This is taking longer than usual. The screenshots below show every step.</span>}
    </div>
  );
}

/** Copies the stream's current frame onto the canvas, so it can stay on screen after the stream drops. */
function snapFrame(img: HTMLImageElement, canvas: HTMLCanvasElement | null): boolean {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return false;
  try {
    if (canvas.width !== img.naturalWidth) canvas.width = img.naturalWidth;
    if (canvas.height !== img.naturalHeight) canvas.height = img.naturalHeight;
    ctx.drawImage(img, 0, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The live browser: an MJPEG stream in an <img>, with a LIVE badge and the time since this method started.
 * While the tab is hidden the stream is dropped, and a new one opens when it is shown again, so live means now.
 * When the server already has its most viewers it answers 503: the area then says so and tries again now and then.
 * When the stream drops while the method is still live, its last frame stays, greyed, with "Live view lost.
 * Reconnecting", and a new connection is tried every 5 seconds until frames come again. An empty answer (204) means
 * the method has ended: the last frame stays until the page hears so.
 */
function LiveView({ url, since, title }: { url: string; since: number; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const still = useRef<HTMLCanvasElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(true);
  const [full, setFull] = useState(false);
  const [lost, setLost] = useState(false);
  const [ended, setEnded] = useState(false);
  const lostNow = useRef(false);
  // The <img> whose stream dropped: only frames on a newer connection end "lost".
  const dropped = useRef<HTMLImageElement | null>(null);
  const snapped = useRef(false);
  const snapAt = useRef(0);
  // Each new connection gets its own address, so the browser never reuses an old stream.
  const [tryN, setTryN] = useState(0);
  useEffect(() => {
    lostNow.current = lost;
  }, [lost]);
  useEffect(() => {
    const onVis = () => {
      const now = document.visibilityState !== "hidden";
      setShown(now);
      if (now) setTryN((n) => n + 1);
    };
    setShown(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  // Too many viewers: try again every 20 seconds while the tab is shown.
  useEffect(() => {
    if (!full || !shown) return;
    const t = setTimeout(() => {
      setFull(false);
      setTryN((n) => n + 1);
    }, 20_000);
    return () => clearTimeout(t);
  }, [full, shown, tryN]);
  // Lost: a new connection every 5 seconds while the tab is shown.
  useEffect(() => {
    if (!lost || !shown) return;
    const t = setTimeout(() => setTryN((n) => n + 1), 5_000);
    return () => clearTimeout(t);
  }, [lost, shown, tryN]);
  useEffect(
    () =>
      onTick(({ t, now }) => {
        setText(clock.current, fmt(t - since));
        const el = img.current;
        const has = !!el && el.naturalWidth > 0;
        // Frames again on a new connection: live as before.
        if (has && lostNow.current && el !== dropped.current) {
          lostNow.current = false;
          setLost(false);
        }
        // Once a second the current frame is kept, for when the stream drops.
        if (has && el && !lostNow.current && now - snapAt.current >= 1000) {
          snapAt.current = now;
          if (snapFrame(el, still.current)) snapped.current = true;
        }
        // Until the first frame has arrived the placeholder shows; an empty answer (204) keeps it.
        const any = has || snapped.current;
        if (box.current && box.current.classList.contains("has-frame") !== any) box.current.classList.toggle("has-frame", any);
      }),
    [since],
  );
  // The <img> cannot read the answer's status, so on an error one short request asks, then lets go at once.
  const onError = async (el: HTMLImageElement) => {
    const ask = new AbortController();
    const status = await fetch(url, { signal: ask.signal, cache: "no-store" })
      .then((r) => r.status)
      .catch(() => 0);
    ask.abort();
    if (status === 503) setFull(true);
    else if (status === 204) {
      setLost(false);
      setEnded(true);
    } else if (!lostNow.current) {
      // Any other failure is a dropped stream: a new connection starts at once, then every 5 seconds.
      lostNow.current = true;
      dropped.current = el;
      setLost(true);
      setTryN((n) => n + 1);
    }
  };
  const src = `${url}${url.includes("?") ? "&" : "?"}c=${tryN}`;
  if (full)
    return (
      <div className="wk-video wk-video-wait wk-video-full" role="status">
        <span>Too many viewers</span>
        <span className="wk-video-sub">The video will be here when this method ends.</span>
      </div>
    );
  return (
    <div ref={box} className={`wk-video wk-live ph-no-capture${lost ? " is-lost" : ""}${ended ? " is-ended" : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {shown && !ended && <img key={src} ref={img} src={src} alt={`${title}: our agent's browser, live`} onError={(e) => onError(e.currentTarget)} />}
      <canvas ref={still} className="wk-live-still" aria-hidden="true" />
      <div className="wk-video-wait wk-live-start" aria-hidden="true">
        <Mark state="live" />
        <span>Starting the browser</span>
      </div>
      <span className="wk-badge wk-badge-live">
        <i aria-hidden="true" />
        Live
      </span>
      <span className="wk-badge wk-badge-clock" aria-label="Time since this method started">
        <span ref={clock}>0:00</span>
      </span>
      {lost && (
        <span className="wk-lost" role="status">
          <Mark state="live" />
          Live view lost. Reconnecting
        </span>
      )}
    </div>
  );
}

/**
 * A replay of a method still running: its recording plays in step with the replay's clock, with no controls, like the
 * live browser of a real run (Aryan, 13 December 2026: a play button on a method still running made no sense). The
 * controls come with the video once the method is over.
 */
function ReplayLive({ url, since, title }: { url: string; since: number; title: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  useEffect(
    () =>
      onTick(({ t }) => {
        setText(clock.current, fmt(t - since));
        const v = ref.current;
        if (!v) return;
        const want = Math.max(0, t - since);
        if (Number.isFinite(v.duration) && want > v.duration) return;
        if (Math.abs(v.currentTime - want) > 1.5) v.currentTime = want;
        if (v.paused && !reducedMotion()) v.play().catch(() => {});
      }),
    [since],
  );
  return (
    <div className="wk-video wk-live has-frame">
      <video ref={ref} src={url} muted playsInline preload="auto" aria-label={`${title}: our agent's browser, replayed`} />
      <span className="wk-badge wk-badge-live">
        <i aria-hidden="true" />
        Live (replay)
      </span>
      <span className="wk-badge wk-badge-clock" aria-label="Time since this method started">
        <span ref={clock}>0:00</span>
      </span>
    </div>
  );
}

/**
 * The method's video. On a live page it starts playing, muted, when it arrives; a finished run never autoplays. Its
 * controls sit in a bar under the picture, not over it, so they never hide the bottom of the recorded page (Aryan, 13
 * December 2026: the play bar covered Typeform's cookie banner). A click on the picture plays or pauses.
 */
function VideoPlayer({ url, title, play }: { url: string; title: string; play: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  useEffect(() => {
    const v = ref.current;
    if (!v || !play || reducedMotion()) return;
    v.muted = true;
    v.play().catch(() => {});
  }, [play]);
  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };
  const full = () => {
    const v = ref.current;
    v?.requestFullscreen?.().catch(() => {});
  };
  return (
    <div className="wk-vplayer">
      <div className="wk-video wk-recorded">
        <video
          ref={ref}
          src={url.includes("#") ? url : `${url}#t=0.1`}
          playsInline
          muted
          preload="auto"
          aria-label={`Video of ${title}`}
          onClick={toggle}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setLength(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
          onDurationChange={(e) => setLength(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        />
        <span className="wk-badge">Video</span>
      </div>
      <div className="wk-vbar">
        <button type="button" className="wk-vbtn" onClick={toggle} aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"}>
          <svg viewBox="0 0 16 16" aria-hidden="true">{playing ? <path d="M5 3.5v9M11 3.5v9" /> : <path d="M5 3l8 5-8 5z" />}</svg>
        </button>
        <span className="wk-vtime">
          {fmt(at)} / {fmt(length)}
        </span>
        <input
          type="range"
          className="wk-vseek"
          min={0}
          max={length || 0}
          step={0.1}
          value={Math.min(at, length || 0)}
          aria-label={`Position in the video of ${title}`}
          onChange={(e) => {
            const v = ref.current;
            if (v) v.currentTime = Number(e.currentTarget.value);
          }}
        />
        <button type="button" className="wk-vbtn" onClick={full} aria-label="Full screen" title="Full screen">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
          </svg>
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Screenshots: one row that scrolls sideways; a click opens the picture large in the page.

function ShotRow({ frames, title, src, fresh, live }: { frames: WalkFrame[]; title: string; src: (file: string | null) => string | null; fresh: Fresh; live: boolean }) {
  const row = useRef<HTMLOListElement>(null);
  const atEnd = useRef(true);
  const count = frames.length;
  // While the run is live, a new screenshot comes into view, unless the viewer scrolled back.
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || !live || !atEnd.current) return;
    el.scrollTo({ left: el.scrollWidth, behavior: reducedMotion() ? "auto" : "smooth" });
  }, [count, live]);
  const onScroll = () => {
    const el = row.current;
    if (el) atEnd.current = el.scrollLeft + el.clientWidth >= el.scrollWidth - 24;
  };
  return (
    <div className="wk-shots">
      <h4 className="wk-shots-h">Screenshots</h4>
      <ol className="wk-row" ref={row} onScroll={onScroll} aria-label={`Screenshots of ${title}`}>
        {frames.map((f, i) => (
          <Shot key={f.id} f={f} n={i + 1} src={src(f.shot)} enter={fresh(f.seq)} />
        ))}
      </ol>
    </div>
  );
}

function Shot({ f, n, src, enter }: { f: WalkFrame; n: number; src: string | null; enter: boolean }) {
  const [appear] = useState(enter);
  const name = f.action || f.label;
  const alt = `What our agent saw${name ? `: ${name}` : ""}`;
  return (
    <li className={`wk-shot${appear ? " enter" : ""}`}>
      {src ? (
        <ImageLink
          className="wk-pic"
          src={src}
          alt={alt}
          label={`Open screenshot ${n} large${name ? `: ${name}` : ""}`}
          caption={
            <>
              <span className="iv-cap-t">
                {n}. {name}
              </span>
              {f.note && <span className="iv-cap-n">{f.note}</span>}
            </>
          }
        >
          <ShotImg key={src} src={src} alt={alt} />
        </ImageLink>
      ) : (
        <pre className="wk-pic wk-out" tabIndex={0}>
          {f.output ?? "Nothing came back."}
        </pre>
      )}
      <p className="wk-cap" title={f.label && f.label !== name ? f.label : undefined}>
        <span className="wk-n">{n}</span>
        <span className="wk-act">{name}</span>
        {f.key && <span className="tag wk-key">{f.key}</span>}
      </p>
      {f.note && <p className="wk-note">{f.note}</p>}
    </li>
  );
}

/** A screenshot that stays hidden until it has loaded (or failed), then fades in; its frame shimmers until then. */
function ShotImg({ src, alt }: { src: string; alt: string }) {
  const img = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(false);
  // A picture already in the cache may have loaded before React listened for it.
  useEffect(() => {
    const el = img.current;
    if (el?.complete && el.naturalWidth > 0) setLoaded(true);
  }, [src]);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={img} src={src} alt={alt} loading="lazy" className={loaded ? "is-loaded" : undefined} onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />
  );
}

// ---------------------------------------------------------------------------
// Calls with no screenshot: a short plain list under the screenshots, one line each.

function CallLines({ frames, title, fresh }: { frames: WalkFrame[]; title: string; fresh: Fresh }) {
  return (
    <div className="wk-lines">
      <h4 className="wk-shots-h">Pages read and requests sent, with no screenshot</h4>
      <ul aria-label={`Pages read and requests sent by ${title}, with no screenshot`}>
        {frames.map((f) => (
          <CallLineItem key={f.id} f={f} enter={fresh(f.seq)} />
        ))}
      </ul>
    </div>
  );
}

function CallLineItem({ f, enter }: { f: WalkFrame; enter: boolean }) {
  const [appear] = useState(enter);
  if (!f.line) return null;
  return (
    <li className={appear ? "enter" : undefined} title={f.url ?? undefined}>
      <span className="wk-line-what">{f.line.what}</span>
      {f.line.result && <span className="wk-line-res">{f.line.result}</span>}
      {f.key && <span className="tag wk-key">{f.key}</span>}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Code's registration request: what our code asked the provider, and what came back, as one block. It happened in our
// code, not in the agent's browser, so no video or screenshot can show it (Aryan, 13 December 2026).

function CodeFrames({ frames, fresh }: { frames: WalkFrame[]; fresh: Fresh }) {
  if (!frames.length) return null;
  return (
    <div className="wk-code">
      {frames.map((f) => (
        <CodeFrame key={f.id} f={f} enter={fresh(f.seq)} />
      ))}
    </div>
  );
}

function CodeFrame({ f, enter }: { f: WalkFrame; enter: boolean }) {
  const [appear] = useState(enter);
  const result = f.line?.result ?? "";
  const created = /^app created/i.test(result);
  const refused = /^refused/i.test(result);
  return (
    <div className={`wk-code-frame wk-req${created ? " is-ok" : refused ? " is-no" : ""}${appear ? " enter" : ""}`}>
      <p className="wk-req-h">{f.line?.what ?? "Asked our code to register an app"}</p>
      {result && <p className="wk-req-r">{result.charAt(0).toUpperCase() + result.slice(1)}</p>}
      {f.text && <p className="wk-code-text">{f.text}</p>}
      <p className="wk-req-n">Sent by our code, not in a browser, so it is not in the video. Client IDs are hidden.</p>
      {f.output && (
        <details className="wk-req-d">
          <summary>What the provider answered</summary>
          <pre className="wk-out" tabIndex={0}>
            {f.output}
          </pre>
        </details>
      )}
    </div>
  );
}
