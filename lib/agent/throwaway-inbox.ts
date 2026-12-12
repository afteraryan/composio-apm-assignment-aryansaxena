/**
 * A free throwaway inbox from mail.tm (no sign-up, no cost). Used only by the sign-up test, on Aryan's machine.
 * API: https://docs.mail.tm
 */
import { randomBytes } from "node:crypto";

const API = "https://api.mail.tm";

export type Inbox = { address: string; password: string; token: string };
export type Email = { id: string; from: string; subject: string; text: string; html: string; at: string };

/** mail.tm answers a plain list or a "hydra" collection, depending on the accept header. */
const items = <T>(r: T[] | { "hydra:member": T[] }): T[] => (Array.isArray(r) ? r : r["hydra:member"] ?? []);

async function call<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { "content-type": "application/json", accept: "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`mail.tm ${path} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

/** Make a new inbox on one of mail.tm's domains. */
export async function createInbox(): Promise<Inbox> {
  type D = { domain: string; isActive: boolean };
  const domain = items(await call<D[] | { "hydra:member": D[] }>("/domains")).find((d) => d.isActive)?.domain;
  if (!domain) throw new Error("mail.tm has no active domain.");
  // No company name in the address: mail.tm refuses some (it refused "stripe..."), and the address says nothing about the test.
  const address = `dev${randomBytes(5).toString("hex")}@${domain}`;
  const password = randomBytes(12).toString("base64url");
  await call("/accounts", { method: "POST", body: JSON.stringify({ address, password }) });
  const { token } = await call<{ token: string }>("/token", { method: "POST", body: JSON.stringify({ address, password }) });
  return { address, password, token };
}

/** Every email in the inbox, newest first. */
export async function readInbox(inbox: Inbox): Promise<Email[]> {
  type M = { id: string; from: { address: string }; subject: string; createdAt: string };
  const list = items(await call<M[] | { "hydra:member": M[] }>("/messages", { token: inbox.token }));
  const out: Email[] = [];
  for (const m of list.slice(0, 10)) {
    const full = await call<{ text?: string; html?: string[] }>(`/messages/${m.id}`, { token: inbox.token });
    out.push({ id: m.id, from: m.from.address, subject: m.subject, text: full.text ?? "", html: (full.html ?? []).join("\n"), at: m.createdAt });
  }
  return out;
}
