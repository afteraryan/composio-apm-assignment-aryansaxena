import { ImageResponse } from "next/og";
import { PreviewCard, SITE_TITLE } from "@/lib/brand/og-card";

// The picture shown when a link to the site is shared.
export const alt = `${SITE_TITLE}: the agent robot holding a pencil`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(<PreviewCard />, size);
}
