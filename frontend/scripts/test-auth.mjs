import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const authPath = fileURLToPath(new URL("../src/auth.js", import.meta.url));
registerHooks({
  load(url, context, nextLoad) {
    if (fileURLToPath(url) === authPath) {
      const src = fs.readFileSync(authPath, "utf8").replaceAll(
        "import.meta.env",
        "({ VITE_COGNITO_REGION: 'ap-southeast-2', VITE_COGNITO_CLIENT_ID: 'client-test-123' })"
      );
      return { format: "module", source: src, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const {
  AUTH_ROLES,
  clearSession,
  confirmForgotPassword,
  confirmSignUp,
  decodeJwtPayload,
  extractPrincipalFromToken,
  forgotPassword,
  getValidIdToken,
  loadSession,
  refreshAuthSession,
  resendConfirmationCode,
  saveSession,
  signIn,
  signUp,
} = await import("../src/auth.js");

function makeJwt(claims) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${b64({ alg: "RS256", typ: "JWT" })}.${b64(claims)}.sig`;
}

let origFetch;
let hadWindow;
let storageMap;
let lastReq;
let mockFetchImpl;

beforeEach(() => {
  origFetch = globalThis.fetch;
  hadWindow = "window" in globalThis;
  storageMap = new Map();
  globalThis.window = {
    sessionStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
  };
  lastReq = null;
  mockFetchImpl = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({}) });
  globalThis.fetch = async (url, init) => {
    lastReq = { url, init };
    return mockFetchImpl(url, init);
  };
});

afterEach(() => {
  globalThis.fetch = origFetch;
  if (!hadWindow) delete globalThis.window;
});

describe("frontend zero-dependency Cognito auth client", () => {
  it("decodes base64url JWT payloads and extracts Cognito principal & role", () => {
    const hostToken = makeJwt({ "cognito:username": "demo-host", "cognito:groups": ["Hosts"], email: "demo-host@zerowaste.local", exp: 2000000000 });
    const volToken = makeJwt({ "cognito:username": "vol-priya", "cognito:groups": "[Volunteers]", email: "vol-priya@zerowaste.local", exp: 2000000000 });

    assert.equal(decodeJwtPayload(hostToken)["cognito:username"], "demo-host");
    assert.equal(decodeJwtPayload("not-a-jwt"), null);
    assert.deepEqual(extractPrincipalFromToken(hostToken), {
      username: "demo-host",
      role: AUTH_ROLES.HOSTS,
      groups: ["Hosts"],
      email: "demo-host@zerowaste.local",
    });
    assert.equal(extractPrincipalFromToken(volToken).role, AUTH_ROLES.VOLUNTEERS);
  });

  it("calls Cognito SignUp, ConfirmSignUp, and ResendConfirmationCode with proper X-Amz-Target headers", async () => {
    await signUp({ username: " new-host ", email: "Host@Example.ORG", password: "Password1", role: AUTH_ROLES.HOSTS });
    assert.equal(lastReq.url, "https://cognito-idp.ap-southeast-2.amazonaws.com/");
    assert.equal(lastReq.init.headers["Content-Type"], "application/x-amz-json-1.1");
    assert.equal(lastReq.init.headers["X-Amz-Target"], "AWSCognitoIdentityProviderService.SignUp");
    const signUpBody = JSON.parse(lastReq.init.body);
    assert.equal(signUpBody.ClientId, "client-test-123");
    assert.equal(signUpBody.Username, "new-host");
    assert.deepEqual(signUpBody.UserAttributes, [
      { Name: "email", Value: "host@example.org" },
      { Name: "custom:role", Value: "Hosts" },
    ]);

    await confirmSignUp({ username: "new-host", code: " 123456 " });
    assert.equal(lastReq.init.headers["X-Amz-Target"], "AWSCognitoIdentityProviderService.ConfirmSignUp");
    assert.equal(JSON.parse(lastReq.init.body).ConfirmationCode, "123456");

    await resendConfirmationCode({ username: "new-host" });
    assert.equal(lastReq.init.headers["X-Amz-Target"], "AWSCognitoIdentityProviderService.ResendConfirmationCode");

    await forgotPassword({ username: " expvol " });
    assert.equal(lastReq.init.headers["X-Amz-Target"], "AWSCognitoIdentityProviderService.ForgotPassword");
    assert.equal(JSON.parse(lastReq.init.body).Username, "expvol");

    await confirmForgotPassword({ username: "expvol", code: " 654321 ", newPassword: "NewPassword1" });
    assert.equal(lastReq.init.headers["X-Amz-Target"], "AWSCognitoIdentityProviderService.ConfirmForgotPassword");
    assert.deepEqual(JSON.parse(lastReq.init.body), {
      ClientId: "client-test-123",
      Username: "expvol",
      ConfirmationCode: "654321",
      Password: "NewPassword1",
    });
  });

  it("signs in via USER_PASSWORD_AUTH, maps friendly Cognito errors, and refreshes expiring sessions automatically", async () => {
    const freshExp = Math.floor(Date.now() / 1000) + 3600;
    const idToken = makeJwt({ "cognito:username": "vol-priya", "cognito:groups": ["Volunteers"], email: "vol-priya@zerowaste.local", exp: freshExp });
    mockFetchImpl = async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ AuthenticationResult: { IdToken: idToken, AccessToken: "acc-1", RefreshToken: "ref-1" } }),
    });

    const login = await signIn({ username: "vol-priya", password: "Password1" });
    assert.equal(login.ok, true);
    assert.equal(login.session.username, "vol-priya");
    assert.equal(login.session.role, AUTH_ROLES.VOLUNTEERS);
    assert.equal(login.session.refreshToken, "ref-1");

    saveSession(login.session);
    assert.equal(loadSession().username, "vol-priya");
    assert.equal(await getValidIdToken(), idToken);

    // Near-expiry triggers REFRESH_TOKEN_AUTH automatically and preserves refreshToken
    const renewedToken = makeJwt({ "cognito:username": "vol-priya", "cognito:groups": ["Volunteers"], exp: freshExp + 3600 });
    saveSession({ ...login.session, expiresAt: Date.now() + 10_000 });
    mockFetchImpl = async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ AuthenticationResult: { IdToken: renewedToken, AccessToken: "acc-2" } }),
    });

    assert.equal(await getValidIdToken(), renewedToken);
    assert.equal(JSON.parse(lastReq.init.body).AuthFlow, "REFRESH_TOKEN_AUTH");
    assert.equal(loadSession().refreshToken, "ref-1");

    // Friendly error mapping
    mockFetchImpl = async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ __type: "NotAuthorizedException", message: "Incorrect username or password." }),
    });
    const failed = await refreshAuthSession("bad-refresh");
    assert.equal(failed.ok, false);
    assert.equal(failed.code, "NotAuthorizedException");

    clearSession();
    assert.equal(loadSession(), null);
  });
});
