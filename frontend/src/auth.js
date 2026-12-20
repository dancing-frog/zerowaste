const COGNITO_REGION = (import.meta.env.VITE_COGNITO_REGION || "ap-southeast-2").trim();
const COGNITO_CLIENT_ID = (import.meta.env.VITE_COGNITO_CLIENT_ID || "").trim();
const COGNITO_ENDPOINT = `https://cognito-idp.${COGNITO_REGION}.amazonaws.com/`;
const SESSION_STORAGE_KEY = "zerowaste_auth_session";
const REFRESH_BUFFER_MS = 60 * 1000;

export const AUTH_ROLES = Object.freeze({ HOSTS: "Hosts", VOLUNTEERS: "Volunteers" });

let inflightRefresh = null;

function decodeBase64Url(segment) {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (segment.length % 4)) % 4);
  if (typeof atob === "function") {
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, "base64").toString("utf8");
}

export function decodeJwtPayload(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try { return JSON.parse(decodeBase64Url(parts[1])); } catch { return null; }
}

function normalizeGroups(raw) {
  if (Array.isArray(raw)) return raw.map((g) => String(g).trim()).filter(Boolean);
  if (typeof raw !== "string") return [];
  return raw.trim().replace(/^\[|\]$/g, "").split(/[\s,]+/).map((g) => g.trim()).filter(Boolean);
}

export function extractPrincipalFromToken(token) {
  const payload = decodeJwtPayload(token);
  if (!payload) return null;
  const username = String(payload["cognito:username"] || payload.username || payload.sub || "").trim();
  if (!username) return null;
  const groups = normalizeGroups(payload["cognito:groups"]);
  const role = groups.includes(AUTH_ROLES.HOSTS) ? AUTH_ROLES.HOSTS : AUTH_ROLES.VOLUNTEERS;
  return { username, role, groups, email: typeof payload.email === "string" ? payload.email : null };
}

function buildSession(authResult, fallback = {}) {
  const idToken = authResult?.IdToken;
  const payload = decodeJwtPayload(idToken);
  if (!idToken || !payload) return null;
  const groups = normalizeGroups(payload["cognito:groups"]);
  const username = String(payload["cognito:username"] || fallback.username || payload.sub || "").trim();
  const role = groups.includes(AUTH_ROLES.HOSTS) ? AUTH_ROLES.HOSTS : AUTH_ROLES.VOLUNTEERS;
  const expiresAt = typeof payload.exp === "number" ? payload.exp * 1000 : Date.now() + 3600 * 1000;
  return {
    username,
    email: typeof payload.email === "string" ? payload.email : fallback.email || null,
    groups,
    role,
    idToken,
    accessToken: authResult.AccessToken || null,
    refreshToken: authResult.RefreshToken || fallback.refreshToken || null,
    expiresAt,
  };
}

function formatCognitoError(type, message) {
  const code = String(type || "").split("#").pop();
  const friendly = {
    NotAuthorizedException: "Incorrect username or password.",
    UserNotConfirmedException: "Account email is not verified yet. Enter your 6-digit verification code.",
    UsernameExistsException: "That username is already taken. Choose another username.",
    CodeMismatchException: "Invalid verification code. Check your email and try again.",
    ExpiredCodeException: "Verification code expired. Request a new code.",
    InvalidPasswordException: "Password must be at least 8 characters with uppercase, lowercase, and a number.",
    LimitExceededException: "Too many attempts. Please wait a moment and try again.",
  };
  return { code, error: friendly[code] || message || "Authentication request failed." };
}

async function cognitoCall(target, payload) {
  if (!COGNITO_CLIENT_ID) return { ok: false, code: "ConfigError", error: "Cognito client ID is not configured." };
  try {
    const res = await fetch(COGNITO_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-amz-json-1.1",
        "X-Amz-Target": `AWSCognitoIdentityProviderService.${target}`,
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = { message: text }; } }
    if (!res.ok) return { ok: false, ...formatCognitoError(data?.__type, data?.message) };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, code: "NetworkError", error: err?.message || "Network error while contacting Cognito." };
  }
}

export async function signUp({ username, email, password, role = AUTH_ROLES.VOLUNTEERS }) {
  const safeRole = role === AUTH_ROLES.HOSTS ? AUTH_ROLES.HOSTS : AUTH_ROLES.VOLUNTEERS;
  return cognitoCall("SignUp", {
    ClientId: COGNITO_CLIENT_ID,
    Username: username.trim(),
    Password: password,
    UserAttributes: [
      { Name: "email", Value: email.trim().toLowerCase() },
      { Name: "custom:role", Value: safeRole },
    ],
  });
}

export async function confirmSignUp({ username, code }) {
  return cognitoCall("ConfirmSignUp", {
    ClientId: COGNITO_CLIENT_ID,
    Username: username.trim(),
    ConfirmationCode: String(code || "").trim(),
  });
}

export async function resendConfirmationCode({ username }) {
  return cognitoCall("ResendConfirmationCode", {
    ClientId: COGNITO_CLIENT_ID,
    Username: username.trim(),
  });
}

export async function forgotPassword({ username }) {
  return cognitoCall("ForgotPassword", {
    ClientId: COGNITO_CLIENT_ID,
    Username: username.trim(),
  });
}

export async function confirmForgotPassword({ username, code, newPassword }) {
  return cognitoCall("ConfirmForgotPassword", {
    ClientId: COGNITO_CLIENT_ID,
    Username: username.trim(),
    ConfirmationCode: String(code || "").trim(),
    Password: newPassword,
  });
}

export async function signIn({ username, password }) {
  const res = await cognitoCall("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    ClientId: COGNITO_CLIENT_ID,
    AuthParameters: { USERNAME: username.trim(), PASSWORD: password },
  });
  if (!res.ok) return res;
  const session = buildSession(res.data?.AuthenticationResult, { username: username.trim() });
  return session ? { ok: true, session } : { ok: false, code: "TokenError", error: "Unexpected authentication response from Cognito." };
}

export async function refreshAuthSession(refreshToken, prevSession = {}) {
  if (!refreshToken) return { ok: false, code: "NoRefreshToken", error: "Session expired. Please sign in again." };
  const res = await cognitoCall("InitiateAuth", {
    AuthFlow: "REFRESH_TOKEN_AUTH",
    ClientId: COGNITO_CLIENT_ID,
    AuthParameters: { REFRESH_TOKEN: refreshToken },
  });
  if (!res.ok) return res;
  const session = buildSession(res.data?.AuthenticationResult, { ...prevSession, refreshToken });
  return session ? { ok: true, session } : { ok: false, code: "TokenError", error: "Failed to refresh authentication session." };
}

export function loadSession() {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.idToken !== "string" || typeof parsed.username !== "string") return null;
    if (typeof parsed.expiresAt === "number" && Date.now() >= parsed.expiresAt && !parsed.refreshToken) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch { return null; }
}

export function saveSession(session) {
  try {
    if (typeof window !== "undefined" && window.sessionStorage && session) {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch { /* ignore storage errors */ }
  return session;
}

export function clearSession() {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch { /* ignore */ }
}

export async function getValidIdToken() {
  const session = loadSession();
  if (!session?.idToken) return null;
  if (typeof session.expiresAt !== "number" || Date.now() < session.expiresAt - REFRESH_BUFFER_MS) return session.idToken;
  if (!session.refreshToken) { clearSession(); return null; }

  if (!inflightRefresh) {
    inflightRefresh = refreshAuthSession(session.refreshToken, session).finally(() => { inflightRefresh = null; });
  }
  const refreshed = await inflightRefresh;
  if (refreshed.ok && refreshed.session) { saveSession(refreshed.session); return refreshed.session.idToken; }
  clearSession();
  return null;
}
