"use client";
/**
 * The one agent button at the top of a guide page (mockup 1, Aryan, 12 December 2026): the main part copies the AI agent
 * prompt; the arrow opens a menu with the prompt, the agent view copied as Markdown, and the agent view opened as a file.
 * Icons are the site's pixel icons: the agent robot (SideIcons OwnerIcon) and two drawn here on the same 12 by 12 grid.
 */
import { useEffect, useRef, useState } from "react";
import { OwnerIcon } from "./SideIcons";
import { agentMenuItems, nextFocus, PROMPT_LABEL, type AgentMenuItem } from "@/lib/guide/agent-menu";
import { track } from "@/lib/analytics/client";
import "./agent-menu.css";

const ART = {
  copy: ["...########.", "...#......#.", "...#......#.", "######....#.", "#....#....#.", "#....#....#.", "#....######.", "#....#......", "#....#......", "#....#......", "######......", "............"],
  open: ["......######", "#####.....##", "#.......##.#", "#......##..#", "#.....##....", "#....##.....", "#..........#", "#..........#", "#..........#", "#..........#", "############", "............"],
  down: ["............", "............", "............", "............", "..##....##..", "...##..##...", "....####....", ".....##.....", "............", "............", "............", "............"],
} as const;

function PixelIcon({ name }: { name: keyof typeof ART }) {
  const d = ART[name].flatMap((row, y) => [...row.matchAll(/#+/g)].map((m) => `M${m.index! * 2} ${y * 2}h${m[0].length * 2}v2h-${m[0].length * 2}z`)).join("");
  return (
    <svg className="am-icon" viewBox="0 0 24 24" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const ItemIcon = ({ item }: { item: AgentMenuItem }) =>
  item.id === "prompt" ? <OwnerIcon owner="agent" /> : <PixelIcon name={item.id === "page" ? "copy" : "open"} />;

type Copied = { id: string; ok: boolean } | null;

async function copyFrom(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status}`);
  await navigator.clipboard.writeText(await res.text());
}

/** promptHint: an extra line under the prompt item, for example while our agent is still testing the guide. */
export default function AgentMenu({ slug, promptHint }: { slug: string; promptHint?: string }) {
  const items = agentMenuItems(slug);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<Copied>(null);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const refs = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    if (!open) return;
    refs.current[0]?.focus();
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  async function copy(item: AgentMenuItem) {
    if (!("copyFrom" in item)) return;
    try {
      await copyFrom(item.copyFrom);
      setCopied({ id: item.id, ok: true });
      track("agent_prompt_copied", { app_slug: slug, item: item.id });
    } catch {
      setCopied({ id: item.id, ok: false });
    }
    setTimeout(() => setCopied(null), 2000);
  }

  function onMenuKey(e: React.KeyboardEvent) {
    if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      if (e.key === "Escape") toggle.current?.focus();
      return;
    }
    const now = refs.current.findIndex((el) => el === document.activeElement);
    const next = nextFocus(now, items.length, e.key);
    if (next === null) return;
    e.preventDefault();
    refs.current[next]?.focus();
  }

  const said = (id: string, label: string) => (copied?.id === id ? (copied.ok ? "Copied" : "Copy failed") : label);
  const prompt = items[0];

  return (
    <div className="agent-menu" ref={root}>
      <div className="am-split">
        <button type="button" className="am-main" onClick={() => { setOpen(false); copy(prompt); }}>
          <OwnerIcon owner="agent" />
          {/* Every label the button can show sits in the same grid cell, so its width never changes (Aryan, 12 December 2026). */}
          <span className="am-steady" aria-live="polite">
            {[PROMPT_LABEL, "Copied", "Copy failed"].map((t) => (
              <span key={t} aria-hidden={t !== said("prompt", PROMPT_LABEL)} className={t === said("prompt", PROMPT_LABEL) ? undefined : "am-off"}>{t}</span>
            ))}
          </span>
        </button>
        <button
          type="button"
          ref={toggle}
          className="am-toggle"
          aria-label="More ways to give this guide to an AI agent"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <span className={open ? "am-chev am-chev-up" : "am-chev"}><PixelIcon name="down" /></span>
        </button>
      </div>
      {open && (
        <div className="am-list" role="menu" aria-label="Give this guide to an AI agent" onKeyDown={onMenuKey}>
          {items.map((item, i) => {
            const body = (
              <>
                <span className="am-item-icon"><ItemIcon item={item} /></span>
                <span className="am-item-text">
                  <span className="am-item-label">{"href" in item ? item.label : said(item.id, item.label)}</span>
                  <span className="am-item-hint">{item.hint}</span>
                  {item.id === "prompt" && promptHint && <span className="am-item-hint am-item-note">{promptHint}</span>}
                </span>
              </>
            );
            return "href" in item ? (
              <a key={item.id} ref={(el) => { refs.current[i] = el; }} role="menuitem" className="am-item" href={item.href} target="_blank" rel="noopener" onClick={() => setOpen(false)}>
                {body}
              </a>
            ) : (
              <button key={item.id} ref={(el) => { refs.current[i] = el; }} type="button" role="menuitem" className="am-item" onClick={() => copy(item)}>
                {body}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
