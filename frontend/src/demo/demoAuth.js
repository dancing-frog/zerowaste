import { signIn } from "../auth.js";

const DEMO_PASSWORD = (import.meta.env.VITE_DEMO_USER_PASSWORD || "").trim();
const CACHE_BUFFER_MS = 60 * 1000;

export const DEMO_HOST_ACCOUNT = "demo-host";
export const DEMO_VOLUNTEER_ACCOUNTS = ["vol-priya", "vol-rohan", "vol-aarav", "vol-meera"];

const sessionCache = new Map();
const inflightByUser = new Map();

export async function getDemoSession(username) {
  if (!DEMO_PASSWORD) return { ok: false, error: "VITE_DEMO_USER_PASSWORD is not configured in frontend/.env.local." };
  const cached = sessionCache.get(username);
  if (cached && typeof cached.expiresAt === "number" && Date.now() < cached.expiresAt - CACHE_BUFFER_MS) {
    return { ok: true, session: cached };
  }

  if (!inflightByUser.has(username)) {
    const req = signIn({ username, password: DEMO_PASSWORD }).finally(() => inflightByUser.delete(username));
    inflightByUser.set(username, req);
  }

  const res = await inflightByUser.get(username);
  if (res.ok && res.session) sessionCache.set(username, res.session);
  return res;
}

export async function getDemoIdToken(username) {
  const res = await getDemoSession(username);
  return res.ok && res.session?.idToken ? { ok: true, token: res.session.idToken } : { ok: false, error: res.error || `Failed to sign in ${username}` };
}

export function clearDemoTokenCache() {
  sessionCache.clear();
}
