import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../..", import.meta.url));
const frontendDir = path.join(rootDir, "frontend");
const backendDir = path.join(rootDir, "backend");

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

describe("architecture, security, CSS, and asset integrity invariants", () => {
  it("enforces strict one-way src/demo/ isolation (zero demo imports in core frontend files)", () => {
    const coreFiles = [
      ...listFiles(path.join(frontendDir, "src", "components")),
      ...listFiles(path.join(frontendDir, "src", "utils")),
      ...listFiles(path.join(frontendDir, "src", "styles")),
      path.join(frontendDir, "src", "api.js"),
      path.join(frontendDir, "src", "auth.js"),
    ];
    for (const file of coreFiles) {
      const content = fs.readFileSync(file, "utf8");
      assert.doesNotMatch(content, /demo\//, `Core file must not import from src/demo/: ${path.relative(rootDir, file)}`);
    }
    const appSrc = fs.readFileSync(path.join(frontendDir, "src", "App.jsx"), "utf8");
    assert.match(appSrc, /import\.meta\.env\.VITE_ENABLE_DEMO_TOOLS === "true"/);
    assert.match(appSrc, /lazy\(\(\) => import\("\.\/demo\/DemoControlBar\.jsx"\)\)/);
  });

  it("ensures LandingPage makes a single public fetch and never polls or requests host PINs", () => {
    const src = fs.readFileSync(path.join(frontendDir, "src", "components", "LandingPage.jsx"), "utf8");
    assert.match(src, /fetchBatches\(\{ includeHostFields: false, limit: 100 \}\)/);
    assert.doesNotMatch(src, /includeHostFields:\s*true/);
    assert.doesNotMatch(src, /setInterval\([^)]*fetchBatches/);
  });

  it("keeps pulsating dot animations removed across the entire frontend", () => {
    const srcFiles = listFiles(path.join(frontendDir, "src"));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf8");
      assert.doesNotMatch(content, /zw-pulse-ring|zw-radar|landing-pulse__dot|footer-status-pill__dot|night-clock__live-dot/, `Pulsating dot found in ${path.relative(rootDir, file)}`);
    }
  });

  it("preserves CSS sticky safeguards, 3D display:contents wrappers, and reduced-motion rules", () => {
    const css = fs.readFileSync(path.join(frontendDir, "src", "styles", "app.css"), "utf8");
    assert.match(css, /html,\s*body\s*\{[^}]*overflow-x:\s*clip/);
    assert.match(css, /\.orbital-cards,\s*\.night-drum__cards\s*\{\s*display:\s*contents;\s*\}/);
    assert.match(css, /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  it("verifies all required hero, video, and favicon public assets exist and are non-empty", () => {
    const required = [
      "public/favicon.svg",
      "public/assets/before-bg.jpg",
      "public/assets/after-bg.jpg",
      "public/assets/before-text-clean.png",
      "public/assets/after-text-clean.png",
      "public/media/spatial-dispatch.mp4",
    ];
    for (const rel of required) {
      const full = path.join(frontendDir, rel);
      assert.ok(fs.existsSync(full), `Missing asset: ${rel}`);
      assert.ok(fs.statSync(full).size > 100, `Empty asset: ${rel}`);
    }
  });

  it("verifies backend ASL state machines and free-tier CloudFormation guardrails stay intact", () => {
    for (const name of ["expiry.asl.json", "noShowRelease.asl.json"]) {
      const asl = JSON.parse(fs.readFileSync(path.join(backendDir, "statemachines", name), "utf8"));
      const states = Object.values(asl.States);
      assert.ok(states.some((s) => s.Type === "Wait"), `${name} missing Wait state`);
      assert.ok(states.some((s) => s.Type === "Task" && Array.isArray(s.Retry)), `${name} missing Task state with Retry`);
    }
    const tpl = fs.readFileSync(path.join(backendDir, "template.yaml"), "utf8");
    assert.match(tpl, /BillingMode:\s*PROVISIONED/);
    assert.match(tpl, /ThrottlingRateLimit:\s*10/);
    assert.match(tpl, /ThrottlingBurstLimit:\s*20/);
    assert.match(tpl, /Type:\s*STANDARD/);
    assert.doesNotMatch(tpl, /Type:\s*EXPRESS/i);
    assert.match(tpl, /IndexName:\s*BatchesByCreatedAt/);
    assert.match(tpl, /AttributeName:\s*ttl/);
    assert.match(tpl, /ZeroWasteUserPool:/);
    assert.match(tpl, /MfaConfiguration:\s*"OFF"/);
    assert.match(tpl, /DefaultAuthorizer:\s*CognitoJwtAuthorizer/);
    assert.match(tpl, /GroupName:\s*Hosts/);
    assert.match(tpl, /GroupName:\s*Volunteers/);
  });

  it("confirms zero personal emails or AWS account IDs are hardcoded in tracked source files", () => {
    const allowedEmails = new Set(["volunteer@organization.org", "partners@zerowaste-rescue.org", "user@example.org", "you@organization.org"]);
    const dummyAccounts = new Set(["000000000000", "123456789012"]);
    const files = [
      ...listFiles(path.join(backendDir, "src")),
      ...listFiles(path.join(backendDir, "scripts")),
      ...listFiles(path.join(frontendDir, "src")),
      path.join(backendDir, "template.yaml"),
    ];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      const emails = content.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
      for (const email of emails) {
        const lower = email.toLowerCase();
        assert.ok(
          allowedEmails.has(lower) || lower.endsWith("@example.test") || lower.endsWith("@example.org") || lower.endsWith("@zerowaste.local"),
          `Unexpected email "${email}" in ${path.relative(rootDir, file)}`
        );
      }
      for (const m of content.matchAll(/arn:aws:[a-z0-9-]+:[a-z0-9-]+:(\d{12}):/g)) {
        assert.ok(dummyAccounts.has(m[1]), `Hardcoded AWS account ID "${m[1]}" in ${path.relative(rootDir, file)}`);
      }
      for (const m of content.matchAll(/https:\/\/([a-z0-9-]+)\.execute-api\.[a-z0-9-]+\.amazonaws\.com/gi)) {
        assert.equal(m[1], "your-api-id", `Hardcoded live API Gateway ID "${m[1]}" in ${path.relative(rootDir, file)}`);
      }
      assert.doesNotMatch(content, /ZeroWaste#Demo/, `Hardcoded demo password in ${path.relative(rootDir, file)}`);
    }
  });
});
