import fs from "node:fs";
import { fileURLToPath } from "node:url";

function loadRootEnv() {
  const envPath = fileURLToPath(new URL("../../.env", import.meta.url));
  if (!fs.existsSync(envPath)) {
    return;
  }

  if (typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
    return;
  }

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const sep = line.indexOf("=");
    if (sep <= 0) {
      continue;
    }
    const key = line.slice(0, sep).trim();
    const val = line
      .slice(sep + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadRootEnv();

export function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env and set ${name}.`
    );
  }
  return value;
}

export const API_BASE_URL = requireEnv("API_BASE_URL").replace(/\/+$/, "");

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitWithProgress(totalSeconds, reason) {
  console.log(`[WAIT] Waiting ${totalSeconds}s (${reason})...`);
  let remaining = totalSeconds;
  while (remaining > 0) {
    const chunk = Math.min(10, remaining);
    await sleep(chunk * 1000);
    remaining -= chunk;
    if (remaining > 0) {
      console.log(`[WAIT]   ${remaining}s remaining (${reason})`);
    }
  }
}

export async function requestRaw(method, path, { headers = {}, body } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = body;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, init);
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  return {
    status: response.status,
    headers: response.headers,
    body: parsed,
    text,
  };
}

export async function requestJson(method, path, payload) {
  const headers = {};
  let body;
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(payload);
  }
  return requestRaw(method, path, { headers, body });
}

export function postJson(path, payload) {
  return requestJson("POST", path, payload);
}

export function createTestRunner() {
  const results = [];

  return {
    record(name, passed, details) {
      results.push({ name, passed, details });
      const label = passed ? "[PASS]" : "[FAIL]";
      console.log(`${label} ${name} - ${details}`);
    },
    summarize() {
      console.log("------------------------------------------------------------");
      const passedCount = results.filter((r) => r.passed).length;
      const failedCount = results.length - passedCount;
      console.log(
        `Summary: ${passedCount}/${results.length} passed, ${failedCount} failed`
      );
      if (failedCount > 0) {
        process.exitCode = 1;
      }
      return { passedCount, failedCount, total: results.length };
    },
  };
}
