/** Reads the admin credentials from a request: the x-admin-secret header, or the cookie set by the login form. */
import { ADMIN_COOKIE, isAdmin } from "./admin";

export function cookieValue(header: string | null, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/** True when the request may see the spend page and use its actions. Locally the page is open. */
export function requestIsAdmin(req: Request): boolean {
  return isAdmin({ header: req.headers.get("x-admin-secret"), cookie: cookieValue(req.headers.get("cookie"), ADMIN_COOKIE) }, { openLocally: true });
}
