/**
 * Alerts to the owner's phone through ntfy: a plain text POST to ${NTFY_URL ?? "https://ntfy.sh"}/${NTFY_TOPIC}.
 * With no NTFY_TOPIC the alert is only logged. A failed send is retried once, then logged. It never throws.
 */
export type Notifier = (title: string, message: string) => Promise<void>;

export const sendNtfy: Notifier = async (title, message) => {
  const topic = process.env.NTFY_TOPIC;
  if (!topic) {
    console.warn(`[alert] ${title}: ${message} (NTFY_TOPIC is not set, so nothing was sent)`);
    return;
  }
  const url = `${(process.env.NTFY_URL ?? "https://ntfy.sh").replace(/\/+$/, "")}/${encodeURIComponent(topic)}`;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { Title: title }, body: message, signal: AbortSignal.timeout(10_000) });
      if (res.ok) return;
      console.warn(`[alert] ntfy answered ${res.status} (attempt ${attempt})`);
    } catch (e) {
      console.warn(`[alert] ntfy send failed (attempt ${attempt}): ${String(e)}`);
    }
  }
  console.warn(`[alert] could not send: ${title}: ${message}`);
};
