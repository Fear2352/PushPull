import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "Push-Pull — Git-Style Version Control for Workouts";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OgImage() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          height: "100%",
          background: "#0a0a0a",
          color: "#fafafa",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            fontSize: 72,
            fontWeight: 800,
            letterSpacing: "-0.02em",
          }}
        >
          PUSH
          <span style={{ color: "#d4ff00" }}>-PULL.</span>
        </div>
        <div
          style={{
            fontSize: 28,
            color: "#999",
            marginTop: 16,
            maxWidth: 700,
            textAlign: "center",
          }}
        >
          Git-style version control for workouts and programs
        </div>
      </div>
    ),
    { ...size },
  );
}
