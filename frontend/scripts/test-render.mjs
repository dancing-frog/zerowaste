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
  it("renders LandingPage with Login + Demo buttons (when enabled), all 9 sections, Food Rescue brand, and 8 stickers", async () => {
    const { default: LandingPage } = await vite.ssrLoadModule("/src/components/LandingPage.jsx");
    const html = renderToStaticMarkup(React.createElement(LandingPage, { showDemoEntry: true, onEnterApp: () => {} }));

    assert.match(html, /ZeroWaste/);
    assert.match(html, /Food Rescue/);
    assert.match(html, />Login</);
    assert.match(html, />Demo</);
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

    const prodHtml = renderToStaticMarkup(React.createElement(LandingPage, { showDemoEntry: false, onEnterApp: () => {} }));
    assert.match(prodHtml, />Login</);
    assert.doesNotMatch(prodHtml, />Demo</);
  });

  it("renders AuthModal, TopBar, ToastStack, BatchCard, VolunteerDispatch, and HostPortal with pickupCode isolation", async () => {
    const { default: AuthModal } = await vite.ssrLoadModule("/src/components/AuthModal.jsx");
    const { default: TopBar } = await vite.ssrLoadModule("/src/components/TopBar.jsx");
    const { default: ToastStack } = await vite.ssrLoadModule("/src/components/ToastStack.jsx");
    const { default: BatchCard, PastOrderCard } = await vite.ssrLoadModule("/src/components/BatchCard.jsx");
    const { default: VolunteerDispatch } = await vite.ssrLoadModule("/src/components/VolunteerDispatch.jsx");
    const { default: HostPortal, HostClaimedCard, PostBatchModal } = await vite.ssrLoadModule("/src/components/HostPortal.jsx");

    const authHtml = renderToStaticMarkup(React.createElement(AuthModal, { showDemoEntry: true, onNavigateHome: () => {} }));
    assert.match(authHtml, /Sign In/);
    assert.match(authHtml, /Create Account/);
    assert.match(authHtml, /Forgot password\?/);
    assert.match(authHtml, /Try Demo Mode/);
    assert.match(authHtml, /Back to Home/);

    const topHtml = renderToStaticMarkup(React.createElement(TopBar, { lastSyncedAt: 1700000000000, isSyncing: false, syncError: null, localNowMs: 1700000005000, authUser: { username: "vol-priya", role: "Volunteers" }, showDemoToggle: true, demoActive: true }));
    assert.match(topHtml, /Demo · ON/);
    assert.match(topHtml, /Email Alerts/);
    assert.match(topHtml, /vol-priya/);
    assert.match(topHtml, /Sign Out/);
    assert.doesNotMatch(topHtml, /brand__logo/);

    const toastHtml = renderToStaticMarkup(React.createElement(ToastStack, { toasts: [{ id: "t1", status: 409, tone: "error", title: "Conflict", detail: "Blocked" }], onDismiss: () => {} }));
    assert.match(toastHtml, /HTTP 409/);

    const publicBatch = {
      ...SAMPLE_BATCH,
      claimsList: [
        ...SAMPLE_BATCH.claimsList,
        { claimId: "clm_other", volunteerId: "vol-rohan", traysCount: 2, status: "CLAIMED", itemBreakdown: [{ itemId: "item_1", name: "Shahi Paneer", qty: 2 }] },
      ],
    };
    delete publicBatch.pickupCode;

    const collapsedHtml = renderToStaticMarkup(React.createElement(BatchCard, { batch: publicBatch, nowMs: 1700000200000, volunteerId: "vol-priya", distanceKm: 1.4, isSelected: true, isExpanded: false, onToggleExpand: () => {} }));
    assert.match(collapsedHtml, /Imperial Courtyard/);
    assert.match(collapsedHtml, /5 of 16 trays/);
    assert.match(collapsedHtml, /1\.4 km/);
    assert.match(collapsedHtml, />Claim</);
    assert.match(collapsedHtml, /Your pickup:/);
    assert.match(collapsedHtml, /Check In/);
    assert.doesNotMatch(collapsedHtml, /Select trays/);
    assert.doesNotMatch(collapsedHtml, /Other Volunteers/);
    assert.doesNotMatch(collapsedHtml, /vol-rohan/);
    assert.doesNotMatch(collapsedHtml, /7391/);

    const expandedHtml = renderToStaticMarkup(React.createElement(BatchCard, { batch: publicBatch, nowMs: 1700000200000, volunteerId: "vol-priya", distanceKm: 1.4, isSelected: true, isExpanded: true, onToggleExpand: () => {} }));
    assert.match(expandedHtml, /Select trays/);
    assert.match(expandedHtml, /Select all/);
    assert.match(expandedHtml, /Confirm Claim/);
    assert.match(expandedHtml, /History \(1\)/);

    const pastHtml = renderToStaticMarkup(React.createElement(PastOrderCard, {
      batch: publicBatch,
      claim: { ...SAMPLE_BATCH.claimsList[0], status: "DELIVERED", deliveredAt: 1700001800000 },
      isSelected: false,
    }));
    assert.match(pastHtml, /Imperial Courtyard/);
    assert.match(pastHtml, /Delivered/);
    assert.match(pastHtml, /8× Shahi Paneer, 3× Dal Makhani/);
    assert.match(pastHtml, /11 trays/);
    assert.doesNotMatch(pastHtml, /16 trays|Other Volunteers|Navigate|Check In|Select trays|7391|Demo/);

    const volHtml = renderToStaticMarkup(React.createElement(VolunteerDispatch, { batches: [publicBatch], loading: false, nowMs: 1700000200000, volunteerId: "vol-priya", busyByBatch: {} }));
    assert.match(volHtml, /Volunteer Dispatch/);
    assert.match(volHtml, /Open Batches/);
    assert.match(volHtml, /role="tab"[^>]*>Active/);
    assert.match(volHtml, /role="tab"[^>]*>Past Orders/);
    assert.doesNotMatch(volHtml, /role="tab"[^>]*>(?:Delivered|All \()/);

    const hostHtml = renderToStaticMarkup(React.createElement(HostPortal, { batches: [SAMPLE_BATCH], loading: false, nowMs: 1700000200000 }));
    assert.match(hostHtml, /\+ Post Food/);
    assert.match(hostHtml, /role="tab"[^>]*>Active/);
    assert.match(hostHtml, /role="tab"[^>]*>Claimed/);
    assert.match(hostHtml, /role="tab"[^>]*>Past Deliveries/);
    assert.match(hostHtml, /role="tab"[^>]*>Expired/);
    assert.match(hostHtml, /Shahi Paneer/);
    assert.match(hostHtml, /5 trays available/);
    assert.doesNotMatch(hostHtml, /Audit Trail|7391|Quick-fill|Demo Timers|\/ 15/);

    const hostClaimHtml = renderToStaticMarkup(React.createElement(HostClaimedCard, { batch: SAMPLE_BATCH, claim: SAMPLE_BATCH.claimsList[0], nowMs: 1700000200000, copiedId: null }));
    assert.match(hostClaimHtml, /vol-priya/);
    assert.match(hostClaimHtml, /Imperial Courtyard/);
    assert.match(hostClaimHtml, /8× Shahi Paneer, 3× Dal Makhani · 11 trays/);
    assert.match(hostClaimHtml, /Auto-releases in/);
    assert.match(hostClaimHtml, /7391/);
    assert.match(hostClaimHtml, />Copy</);

    const hostCheckedInHtml = renderToStaticMarkup(React.createElement(HostClaimedCard, { batch: SAMPLE_BATCH, claim: { ...SAMPLE_BATCH.claimsList[0], status: "CHECKED_IN" }, nowMs: 1700000200000, copiedId: null }));
    assert.match(hostCheckedInHtml, /Checked in · En route/);
    assert.doesNotMatch(hostCheckedInHtml, /7391/);

    const modalHtml = renderToStaticMarkup(React.createElement(PostBatchModal, { onClose: () => {}, onCreateBatch: async () => ({}), onCreated: () => {} }));
    assert.match(modalHtml, /Post Surplus Food/);
    assert.match(modalHtml, />Food Items</);
    assert.doesNotMatch(modalHtml, /Quick-fill|Demo Timers|\/ 15/);
  });

  it("renders isolated src/demo/ components (DemoControlBar, ConcurrencyArena, AwsProofDrawer)", async () => {
    const { default: DemoControlBar } = await vite.ssrLoadModule("/src/demo/DemoControlBar.jsx");
    const { default: ConcurrencyArena } = await vite.ssrLoadModule("/src/demo/ConcurrencyArena.jsx");
    const { default: AwsProofDrawer } = await vite.ssrLoadModule("/src/demo/AwsProofDrawer.jsx");

    const barHtml = renderToStaticMarkup(React.createElement(DemoControlBar, { activeTab: "arena", volunteerId: "vol-priya", onSelectTab: () => {}, onChangeVolunteerId: () => {} }));
    assert.match(barHtml, /Concurrency Arena/);
    assert.match(barHtml, /vol-priya/);
    assert.doesNotMatch(barHtml, /<input/);

    const arenaHtml = renderToStaticMarkup(React.createElement(ConcurrencyArena, { batches: [SAMPLE_BATCH], onRefreshBatches: () => {}, onPushToast: () => {} }));
    assert.match(arenaHtml, /Multi-Item Partial Claim Concurrency Arena/);
    assert.match(arenaHtml, /vol-meera/);

    const drawerHtml = renderToStaticMarkup(React.createElement(AwsProofDrawer, { lastSyncedAt: 1700000000000 }));
    assert.match(drawerHtml, /AWS Live Trace/);
    assert.match(drawerHtml, /BatchesByCreatedAt/);
  });

  it("renders App root route (/) as LandingPage, (/app) unauthenticated as AuthModal, and (/app) authenticated role-locked", async () => {
    const { default: App } = await vite.ssrLoadModule("/src/App.jsx");

    globalThis.window.location.pathname = "/";
    globalThis.window.sessionStorage.getItem = () => null;
    const homeHtml = renderToStaticMarkup(React.createElement(App));
    assert.match(homeHtml, /id="live-snapshot"/);
    assert.match(homeHtml, /KITCHEN STICKER TRAY/);

    globalThis.window.location.pathname = "/app";
    const unauthAppHtml = renderToStaticMarkup(React.createElement(App));
    assert.match(unauthAppHtml, /Sign in to ZeroWaste/);
    assert.doesNotMatch(unauthAppHtml, /Volunteer Dispatch/);

    const volSession = JSON.stringify({ username: "real-vol", role: "Volunteers", groups: ["Volunteers"], idToken: "a.b.c", expiresAt: Date.now() + 3600_000 });
    globalThis.window.sessionStorage.getItem = () => volSession;
    const volAppHtml = renderToStaticMarkup(React.createElement(App));
    assert.match(volAppHtml, /Volunteer Dispatch/);
    assert.match(volAppHtml, /real-vol/);
    assert.doesNotMatch(volAppHtml, /\+ Post Food/);

    const hostSession = JSON.stringify({ username: "real-host", role: "Hosts", groups: ["Hosts"], idToken: "a.b.c", expiresAt: Date.now() + 3600_000 });
    globalThis.window.sessionStorage.getItem = () => hostSession;
    const hostAppHtml = renderToStaticMarkup(React.createElement(App));
    assert.match(hostAppHtml, /\+ Post Food/);
    assert.match(hostAppHtml, /real-host/);
    assert.doesNotMatch(hostAppHtml, /Volunteer Dispatch/);
    globalThis.window.sessionStorage.getItem = () => null;
  });
});
