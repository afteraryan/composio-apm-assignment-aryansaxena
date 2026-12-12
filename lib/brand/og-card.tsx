/**
 * The site's robot and link preview card, as elements for next/og's ImageResponse (app/apple-icon.tsx,
 * app/opengraph-image.tsx, app/twitter-image.tsx). The robot is drawn with the rectangles of lib/brand/robot-pixels.ts
 * at a whole number of pixels per unit, so its edges stay sharp.
 */
import { ROBOT_BODY, ROBOT_EYES, ROBOT_PENCIL, type PixelRect } from "./robot-pixels";

export const BRAND_BG = "#141414";
export const BRAND_INK = "#ededed";
export const SITE_TITLE = "OAuth setup guides";
export const SITE_LINE = "Look up any app. Get a guide to registering its OAuth app.";

const rects = (list: PixelRect[], fill: string) => list.map((r, i) => <rect key={`${fill}-${i}`} x={r.x} y={r.y} width={r.w} height={r.h} fill={fill} />);

/** The robot, `scale` pixels per unit. With the pencil it spans units x 1 to 35, without it x 1 to 23; y 3 to 21. */
export function RobotPixels({ scale, pencil }: { scale: number; pencil?: boolean }) {
  const w = pencil ? 34 : 22;
  return (
    <svg width={w * scale} height={18 * scale} viewBox={`1 3 ${w} 18`} shapeRendering="crispEdges">
      {rects(ROBOT_BODY, BRAND_INK)}
      {rects(ROBOT_EYES, BRAND_INK)}
      {pencil && rects(ROBOT_PENCIL, BRAND_INK)}
    </svg>
  );
}

/** The link preview: the robot holding its pencil, the site's name and one line on what it does. 1200 by 630. */
export function PreviewCard() {
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", padding: "0 88px", gap: 72, background: BRAND_BG, color: BRAND_INK }}>
      <RobotPixels scale={12} pencil />
      <div style={{ display: "flex", flexDirection: "column", gap: 24, flex: 1 }}>
        <div style={{ fontSize: 76, lineHeight: 1.05, letterSpacing: -1.5 }}>{SITE_TITLE}</div>
        <div style={{ fontSize: 34, lineHeight: 1.35, color: "#a3a3a3" }}>{SITE_LINE}</div>
      </div>
    </div>
  );
}
