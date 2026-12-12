import { ADMIN_COOKIE, adminSecret, cookieTokenFor, loginBlocked, noteFailedLogin, secretMatches } from "@/lib/spend/admin";
import { isDeployed } from "@/lib/spend/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const back = (headers: Record<string, string> = {}, to = "/admin/spend") => new Response(null, { status: 303, headers: { Location: to, ...headers } });

/**
 * POST (form field "password"): the login for the spend page. A correct password sets the admin cookie, which holds
 * a keyed hash of the secret and not the secret. A wrong one goes back to the form after a short fixed delay.
 * Wrong passwords are limited for the whole server (see lib/spend/admin.ts): the answer is then 429.
 * 404 when no usable ADMIN_SECRET is set. The password is never read from an address.
 */
export async function POST(req: Request) {
  const secret = adminSecret();
  if (!secret) return new Response("Not found", { status: 404 });
  if (loginBlocked()) return new Response("Too many wrong passwords. Try again in a few minutes.", { status: 429 });
  let password = "";
  try {
    password = String((await req.formData()).get("password") ?? "");
  } catch {
    /* not a form post: treated as a wrong password */
  }
  if (!secretMatches(password, secret)) {
    noteFailedLogin();
    await new Promise((r) => setTimeout(r, 1000));
    return back({}, "/admin/spend?wrong=1");
  }
  const secure = isDeployed() ? "; Secure" : "";
  return back({ "Set-Cookie": `${ADMIN_COOKIE}=${cookieTokenFor(secret)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure}` });
}
