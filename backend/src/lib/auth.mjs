import { json } from "./domain.mjs";

export const ROLE_GROUPS = Object.freeze({
  HOSTS: "Hosts",
  VOLUNTEERS: "Volunteers",
});

export function parseCognitoGroups(raw) {
  if (Array.isArray(raw)) return raw.map((g) => String(g).trim()).filter(Boolean);
  if (typeof raw !== "string") return [];
  const stripped = raw.trim().replace(/^\[|\]$/g, "").trim();
  if (!stripped) return [];
  return stripped.split(/[\s,]+/).map((g) => g.trim()).filter(Boolean);
}

export function getAuthContext(event) {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  if (!claims || typeof claims !== "object") return null;

  const sub = typeof claims.sub === "string" ? claims.sub.trim() : "";
  const rawUsername = claims["cognito:username"] ?? claims.username ?? sub;
  const username = typeof rawUsername === "string" ? rawUsername.trim() : "";
  if (!username) return null;

  const email = typeof claims.email === "string" && claims.email.trim() ? claims.email.trim().toLowerCase() : null;
  const groups = parseCognitoGroups(claims["cognito:groups"]);

  return {
    sub: sub || username,
    username,
    email,
    groups,
    isHost: groups.includes(ROLE_GROUPS.HOSTS),
    isVolunteer: groups.includes(ROLE_GROUPS.VOLUNTEERS),
  };
}

export function requireAuth(event) {
  const auth = getAuthContext(event);
  return auth ? { ok: true, auth } : { ok: false, response: json(401, { error: "Authentication required" }) };
}

export function requireGroup(event, groupName) {
  const authRes = requireAuth(event);
  if (!authRes.ok) return authRes;
  if (!authRes.auth.groups.includes(groupName)) {
    return { ok: false, response: json(403, { error: `Forbidden: requires ${groupName} role` }) };
  }
  return authRes;
}
