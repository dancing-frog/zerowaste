import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function loadRootEnv() {
  const envPath = fileURLToPath(new URL("../../.env", import.meta.url));
  if (!fs.existsSync(envPath)) return;

  if (typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
    return;
  }

  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const sep = line.indexOf("=");
    if (sep <= 0) continue;
    const key = line.slice(0, sep).trim();
    const val = line.slice(sep + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadRootEnv();

export function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable ${name}. Copy .env.example to .env and set ${name}.`);
  return value;
}

export const AWS_REGION = process.env.AWS_REGION?.trim() || "ap-southeast-2";
export const STACK_NAME = process.env.STACK_NAME?.trim() || "zerowaste";
export const API_BASE_URL = requireEnv("API_BASE_URL").replace(/\/+$/, "");
export const getDemoUserPassword = () => requireEnv("DEMO_USER_PASSWORD");

let cachedOutputs = null;
export function getStackOutputs() {
  if (cachedOutputs) return cachedOutputs;
  try {
    const raw = execFileSync(
      "aws",
      ["cloudformation", "describe-stacks", "--stack-name", STACK_NAME, "--region", AWS_REGION, "--output", "json"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    );
    const stack = JSON.parse(raw)?.Stacks?.[0];
    cachedOutputs = Object.fromEntries((stack?.Outputs || []).map((o) => [o.OutputKey, o.OutputValue]));
  } catch {
    cachedOutputs = {};
  }
  return cachedOutputs;
}

export function getCognitoClientId() {
  const id = process.env.USER_POOL_CLIENT_ID?.trim() || getStackOutputs().UserPoolClientId;
  if (!id) throw new Error("Missing USER_POOL_CLIENT_ID (env or CloudFormation output UserPoolClientId).");
  return id;
}

const tokenCache = new Map();
export async function cognitoSignIn(username, password = getDemoUserPassword()) {
  const key = `${username}:${password}`;
  if (tokenCache.has(key)) return tokenCache.get(key);
  const clientId = getCognitoClientId();
  const res = await fetch(`https://cognito-idp.${AWS_REGION}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth",
    },
    body: JSON.stringify({
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: clientId,
      AuthParameters: { USERNAME: username, PASSWORD: password },
    }),
  });
  const data = await res.json();
  const idToken = data?.AuthenticationResult?.IdToken;
  if (!res.ok || !idToken) {
    throw new Error(`Cognito sign-in failed for ${username} (HTTP ${res.status}): ${data?.message || JSON.stringify(data)}`);
  }
  tokenCache.set(key, idToken);
  return idToken;
}

export async function getDemoTokens(usernames = ["demo-host", "vol-priya", "vol-rohan", "vol-aarav", "vol-meera"]) {
  const entries = await Promise.all(usernames.map(async (u) => [u, await cognitoSignIn(u)]));
  return Object.fromEntries(entries);
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitWithProgress(totalSeconds, reason) {
  console.log(`[WAIT] Waiting ${totalSeconds}s (${reason})...`);
  let remaining = totalSeconds;
  while (remaining > 0) {
    const chunk = Math.min(10, remaining);
    await sleep(chunk * 1000);
    remaining -= chunk;
    if (remaining > 0) console.log(`[WAIT]   ${remaining}s remaining (${reason})`);
  }
}

export async function requestRaw(method, path, { headers = {}, body, token } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  const init = { method, headers: finalHeaders };
  if (body !== undefined) init.body = body;

  const response = await fetch(`${API_BASE_URL}${path}`, init);
  const text = await response.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }

  return { status: response.status, headers: response.headers, body: parsed, text };
}

export async function requestJson(method, path, payload, { token, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  let body;
  if (payload !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
    body = JSON.stringify(payload);
  }
  return requestRaw(method, path, { headers: reqHeaders, body, token });
}

export const postJson = (path, payload, opts) => requestJson("POST", path, payload, opts);

export function createTestRunner() {
  const results = [];
  return {
    record(name, passed, details) {
      results.push({ name, passed, details });
      console.log(`${passed ? "[PASS]" : "[FAIL]"} ${name} - ${details}`);
    },
    summarize() {
      console.log("------------------------------------------------------------");
      const passedCount = results.filter((r) => r.passed).length;
      const failedCount = results.length - passedCount;
      console.log(`Summary: ${passedCount}/${results.length} passed, ${failedCount} failed`);
      if (failedCount > 0) process.exitCode = 1;
      return { passedCount, failedCount, total: results.length };
    },
  };
}
