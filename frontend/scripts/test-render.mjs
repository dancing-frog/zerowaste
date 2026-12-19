import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const frontendRoot = fileURLToPath(new URL("..", import.meta.url));
let vite;
let hadWindow;
let hadDocument;

function installBrowserGlobals(pathname = "/") {
  globalThis.window = {
    location: { pathname },
    screen: {},
    devicePixelRatio: 1,
    navigator: { userAgent: "node", platform: "win" },
    document: { documentElement: { style: {} }, createElement: () => ({ style: {} }) },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.document = globalThis.window.document;
}

const SAMPLE_BATCH = {
  batchId: "b-render-1",
  venueName: "Imperial Courtyard",
  location: "Gate 3, Chhatarpur",
  foodSummary: "12x Shahi Paneer, 4x Dal Makhani",
  lat: 28.504126,
  lng: 77.184612,
  traysTotal: 16,
  traysAvailable: 5,
  traysClaimed: 11,
  traysCheckedIn: 0,
  traysDelivered: 0,
  status: "PARTIALLY_CLAIMED",
  expired: false,
  demoMode: true,
  pickupCode: "7391",
  createdAt: 1700000000000,
  expiresAt: 1700005400000,
  itemsList: [
    { itemId: "item_1", name: "Shahi Paneer", traysTotal: 12, traysAvailable: 4 },
    { itemId: "item_2", name: "Dal Makhani", traysTotal: 4, traysAvailable: 1 },
  ],
  claimsList: [
    {
      claimId: "clm_1",
      volunteerId: "vol-priya",
      traysCount: 11,
      status: "CLAIMED",
      claimedAt: 1700000100000,
      claimExpiresAt: 1700000900000,
      itemBreakdown: [{ itemId: "item_1", name: "Shahi Paneer", qty: 8 }, { itemId: "item_2", name: "Dal Makhani", qty: 3 }],
    },
  ],
  history: [{ event: "CREATED", at: 1700000000000, actor: "Imperial Courtyard", note: "Posted 16 trays" }],
};

before(async () => {
  hadWindow = "window" in globalThis;
  hadDocument = "document" in globalThis;
  installBrowserGlobals("/");
  vite = await createServer({
    root: frontendRoot,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    ssr: { noExternal: [] },
  });
});

after(async () => {
  await vite?.close();
  if (!hadWindow) delete globalThis.window;
  if (!hadDocument) delete globalThis.document;
});

describe("React component SSR smoke tests (all landing, workspace, and demo views)", () => {
  it("renders LandingPage with all 9 sections, zero Before/After labels, Food Rescue brand, and 8 stickers", async () => {
    const { default: LandingPage } = await vite.ssrLoadModule("/src/components/LandingPage.jsx");
    const html = renderToStaticMarkup(React.createElement(LandingPage, { demoToolsEnabled: true, onEnterApp: () => {} }));

    assert.match(html, /ZeroWaste/);
    assert.match(html, /Food Rescue/);
    assert.doesNotMatch(html, /Winter Food Rescue/);
    assert.doesNotMatch(html, />Before<|>After</);
    for (const id of ["live-snapshot", "how-it-works", "surplus-estimator", "safety-controls", "night-walkthrough", "common-questions"]) {
      assert.match(html, new RegExp(`id="${id}"`), `Missing section #${id}`);
    }
    assert.match(html, /Spatial Dispatch/);
    assert.match(html, /\/media\/spatial-dispatch\.mp4/);
    assert.match(html, /KITCHEN STICKER TRAY/);
    assert.equal((html.match(/class="sticker-item"/g) || []).length, 8);
    assert.doesNotMatch(html, /Built for closing time at 11:30 PM/);
  });

  it("renders TopBar, ToastStack, BatchCard, VolunteerDispatch, and HostPortal with pickupCode isolation", async () => {
    const { default: TopBar } = await vite.ssrLoadModule("/src/components/TopBar.jsx");
    const { default: ToastStack } = await vite.ssrLoadModule("/src/components/ToastStack.jsx");
    const { default: BatchCard } = await vite.ssrLoadModule("/src/components/BatchCard.jsx");
    const { default: VolunteerDispatch } = await vite.ssrLoadModule("/src/components/VolunteerDispatch.jsx");
    const { default: HostPortal } = await vite.ssrLoadModule("/src/components/HostPortal.jsx");

    const topHtml = renderToStaticMarkup(React.createElement(TopBar, { lastSyncedAt: 1700000000000, isSyncing: false, syncError: null, localNowMs: 1700000005000, showDemoToggle: true, demoActive: true }));
    assert.match(topHtml, /Demo · ON/);
    assert.match(topHtml, /Email Alerts/);
    assert.doesNotMatch(topHtml, /brand__logo/);

    const toastHtml = renderToStaticMarkup(React.createElement(ToastStack, { toasts: [{ id: "t1", status: 409, tone: "error", title: "Conflict", detail: "Blocked" }], onDismiss: () => {} }));
    assert.match(toastHtml, /HTTP 409/);

    const publicBatch = { ...SAMPLE_BATCH };
    delete publicBatch.pickupCode;
    const cardHtml = renderToStaticMarkup(React.createElement(BatchCard, { batch: publicBatch, nowMs: 1700000200000, volunteerId: "vol-priya", distanceKm: 1.4, isSelected: true }));
    assert.match(cardHtml, /Imperial Courtyard/);
    assert.match(cardHtml, /1\.4 km away/);
    assert.match(cardHtml, /Check In/);
    assert.doesNotMatch(cardHtml, /7391/);

    const volHtml = renderToStaticMarkup(React.createElement(VolunteerDispatch, { batches: [publicBatch], loading: false, nowMs: 1700000200000, volunteerId: "vol-priya", busyByBatch: {} }));
    assert.match(volHtml, /Volunteer Dispatch/);
    assert.match(volHtml, /Open Batches/);

    const hostHtml = renderToStaticMarkup(React.createElement(HostPortal, { batches: [SAMPLE_BATCH], loading: false, nowMs: 1700000200000, presets: [] }));
    assert.match(hostHtml, /Venue Pickup PIN/);
    assert.match(hostHtml, /7391/);
  });

  it("renders isolated src/demo/ components (DemoControlBar, ConcurrencyArena, AwsProofDrawer)", async () => {
    const { default: DemoControlBar } = await vite.ssrLoadModule("/src/demo/DemoControlBar.jsx");
    const { default: ConcurrencyArena } = await vite.ssrLoadModule("/src/demo/ConcurrencyArena.jsx");
    const { default: AwsProofDrawer } = await vite.ssrLoadModule("/src/demo/AwsProofDrawer.jsx");

    const barHtml = renderToStaticMarkup(React.createElement(DemoControlBar, { activeTab: "arena", volunteerId: "vol-priya", onSelectTab: () => {}, onChangeVolunteerId: () => {} }));
    assert.match(barHtml, /Concurrency Arena/);
    assert.match(barHtml, /vol-priya/);

    const arenaHtml = renderToStaticMarkup(React.createElement(ConcurrencyArena, { batches: [SAMPLE_BATCH], onRefreshBatches: () => {}, onPushToast: () => {} }));
    assert.match(arenaHtml, /Multi-Item Partial Claim Concurrency Arena/);
    assert.match(arenaHtml, /vol-meera/);

    const drawerHtml = renderToStaticMarkup(React.createElement(AwsProofDrawer, { lastSyncedAt: 1700000000000 }));
    assert.match(drawerHtml, /AWS Live Trace/);
    assert.match(drawerHtml, /BatchesByCreatedAt/);
  });

  it("renders App root route (/) as LandingPage and (/app) as Dispatch Workspace", async () => {
    const { default: App } = await vite.ssrLoadModule("/src/App.jsx");

    globalThis.window.location.pathname = "/";
    const homeHtml = renderToStaticMarkup(React.createElement(App));
    assert.match(homeHtml, /id="live-snapshot"/);
    assert.match(homeHtml, /KITCHEN STICKER TRAY/);

    globalThis.window.location.pathname = "/app";
    const appHtml = renderToStaticMarkup(React.createElement(App));
    assert.match(appHtml, /Volunteer Dispatch/);
    assert.match(appHtml, /Email Alerts/);
    assert.doesNotMatch(appHtml, /KITCHEN STICKER TRAY/);
  });
});
