/**
 * Runs once when the server starts. With POSTHOG_KEY set it copies the server's console output to PostHog Logs
 * (lib/analytics/logs.ts). Without it, it does nothing.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.POSTHOG_KEY?.trim()) return;
  try {
    const { mirrorConsoleToPostHog } = await import("./lib/analytics/logs");
    mirrorConsoleToPostHog();
  } catch (e) {
    console.warn("[analytics] could not start sending logs to PostHog", e);
  }
}
