"use client";
/**
 * A screenshot that opens large in the page, not in a new tab. The link still points at the image, so without
 * JavaScript (or with Ctrl, Cmd or the middle button) it opens the image as before.
 *
 * The viewer is a native modal dialog: it keeps focus inside, Escape closes it, and focus goes back to the link. A
 * click outside the image or on the X closes it too. The page does not scroll behind it.
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

type Props = {
  src: string;
  /** The image's description in the viewer. */
  alt: string;
  className?: string;
  /** The link's own name for screen readers. */
  label?: string;
  tabIndex?: number;
  /** Text shown just above the image in the viewer, such as a screenshot's caption. */
  caption?: ReactNode;
  children: ReactNode;
};

export default function ImageLink({ src, alt, className, label, tabIndex, caption, children }: Props) {
  const [open, setOpen] = useState(false);
  const link = useRef<HTMLAnchorElement>(null);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    link.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <a ref={link} className={className} href={src} target="_blank" rel="noreferrer" aria-label={label} aria-haspopup="dialog" tabIndex={tabIndex} onClick={onClick}>
        {children}
      </a>
      {open && <ImageViewer src={src} alt={alt} caption={caption} onClose={close} />}
    </>
  );
}

export function ImageViewer({ src, alt, caption, onClose }: { src: string; alt: string; caption?: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (!d.open) d.showModal();
    // The page keeps its place and does not scroll behind the viewer; the scrollbar's width is kept so nothing shifts.
    const root = document.documentElement;
    const before = { overflow: root.style.overflow, paddingRight: root.style.paddingRight };
    const bar = window.innerWidth - root.clientWidth;
    root.style.overflow = "hidden";
    if (bar > 0) root.style.paddingRight = `${bar}px`;
    // Escape fires "cancel"; the dialog then closes itself, and React is told.
    const onCancel = (e: Event) => {
      e.preventDefault();
      closeRef.current();
    };
    d.addEventListener("cancel", onCancel);
    return () => {
      d.removeEventListener("cancel", onCancel);
      if (d.open) d.close();
      root.style.overflow = before.overflow;
      root.style.paddingRight = before.paddingRight;
    };
  }, []);

  // A click anywhere but the image (the dark backdrop around it) closes the viewer.
  // React passes events from a portal up its own tree (a player listens for arrow keys), so they stop here.
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    e.stopPropagation();
    if (!(e.target instanceof HTMLImageElement) && !(e.target instanceof Element && e.target.closest(".iv-cap"))) onClose();
  };

  return createPortal(
    <dialog ref={dialog} className="iv" aria-label={alt} onClick={onClick} onKeyDown={(e) => e.stopPropagation()}>
      {caption ? (
        <figure className="iv-fig">
          <figcaption className="iv-cap">{caption}</figcaption>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="iv-img" src={src} alt={alt} />
        </figure>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="iv-img" src={src} alt={alt} />
      )}
      <button type="button" className="iv-close" aria-label="Close" autoFocus>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
        </svg>
      </button>
    </dialog>,
    document.body,
  );
}
