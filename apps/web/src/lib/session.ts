import { cookies } from "next/headers";

export const SESSION_COOKIE = "mindit_sid";
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

/** should the session cookie carry the Secure attribute? controlled by MINDIT_COOKIE_SECURE / https APP_URL */
export function cookieSecure(): boolean {
  if (process.env.MINDIT_COOKIE_SECURE === "true") return true;
  if (process.env.MINDIT_COOKIE_SECURE === "false") return false;
  return (process.env.MINDIT_APP_URL ?? "").startsWith("https://");
}

/**
 * Per-browser identity for credits and inference accounting.
 *
 * The id is a random UUID kept in an httpOnly cookie. Accounting and billing
 * routes only ever use this server-side id — request bodies cannot pick or
 * spoof a user id, so one visitor can never spend another visitor's credit.
 * Returns the ledger user id (`u-<uuid>`), setting the cookie on first visit.
 */
export async function sessionUserId(): Promise<string> {
  const store = await cookies();
  const existing = store.get(SESSION_COOKIE)?.value;
  if (existing && UUID_RE.test(existing)) return `u-${existing}`;
  const fresh = crypto.randomUUID();
  try {
    store.set(SESSION_COOKIE, fresh, {
      httpOnly: true,
      sameSite: "lax",
      secure: cookieSecure(),
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  } catch {
    // cookies can only be mutated in route handlers / server actions; the
    // returned id is still valid for this request.
  }
  return `u-${fresh}`;
}
