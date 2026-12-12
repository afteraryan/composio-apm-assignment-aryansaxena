/**
 * A visible mouse pointer in the sign-up agent's browser (Aryan, 12 December 2026). A headless browser draws no mouse,
 * so the page draws one: it glides to where the agent acts, and a ring pulses when it clicks. It lives in every page
 * from the moment it loads (context.addInitScript), so the live view, the video and the screenshots all show it, above
 * the blur of private values. It never takes clicks.
 */

/** How long the pointer takes to glide to a new place, in milliseconds. Code waits this long before it clicks. */
export const CURSOR_MOVE_MS = 450;

export const CURSOR_SCRIPT = `(() => {
  if (window.__agentCursor) return;
  let x = -100, y = -100, el = null;
  const make = () => {
    el = document.createElement("div");
    el.id = "__agent_cursor";
    el.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;transition:transform ${CURSOR_MOVE_MS}ms cubic-bezier(.2,.7,.2,1);will-change:transform";
    el.innerHTML = '<svg style="position:absolute;left:-2px;top:-2px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))" width="26" height="32" viewBox="0 0 14 17"><path d="M1 1 L1 14 L4.5 10.5 L7 16 L9 15 L6.6 9.6 L11.5 9.6 Z" fill="#fff" stroke="#000" stroke-width="1.2" stroke-linejoin="round"/></svg>';
  };
  const attach = () => {
    if (!el) make();
    if (el.parentNode !== document.documentElement && document.documentElement) document.documentElement.appendChild(el);
  };
  const put = (nx, ny, glide) => {
    attach();
    x = nx; y = ny;
    el.style.transition = glide ? "transform ${CURSOR_MOVE_MS}ms cubic-bezier(.2,.7,.2,1)" : "none";
    el.style.transform = "translate(" + x + "px," + y + "px)";
  };
  // Pages that replace their whole document get the pointer back.
  new MutationObserver(() => { if (el && x >= 0) attach(); }).observe(document, { childList: true, subtree: false });
  Object.defineProperty(window, "__agentCursor", { value: {
    place: (nx, ny) => put(nx, ny, false),
    moveTo: (nx, ny) => put(nx, ny, true),
    // A click: eight short straight lines burst out from the point, travel a little way and fade (Aryan, 12 December 2026).
    click: () => {
      attach();
      const burst = document.createElement("div");
      burst.style.cssText = "position:absolute;left:0;top:0;width:0;height:0";
      for (let i = 0; i < 8; i++) {
        const a = i * 45;
        const line = document.createElement("div");
        line.style.cssText = "position:absolute;left:-1.5px;top:-6px;width:3px;height:12px;border-radius:2px;background:#ff3b30;transform-origin:50% 50%";
        line.animate(
          [
            { transform: "rotate(" + a + "deg) translateY(-8px) scaleY(1)", opacity: 1 },
            { transform: "rotate(" + a + "deg) translateY(-17px) scaleY(.9)", opacity: 1, offset: 0.55 },
            { transform: "rotate(" + a + "deg) translateY(-25px) scaleY(.5)", opacity: 0 },
          ],
          { duration: 650, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" },
        );
        burst.appendChild(line);
      }
      el.appendChild(burst);
      setTimeout(() => burst.remove(), 750);
    },
  } });
})()`;
