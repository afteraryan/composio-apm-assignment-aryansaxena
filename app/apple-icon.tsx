import { ImageResponse } from "next/og";
import { BRAND_BG, RobotPixels } from "@/lib/brand/og-card";

// The home screen icon: the robot, light on dark. Square and full bleed, as the phone rounds the corners itself.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: BRAND_BG }}>
        <RobotPixels scale={6} />
      </div>
    ),
    size,
  );
}
