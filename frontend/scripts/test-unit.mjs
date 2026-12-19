import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BATCH_STATUS,
  buildMapsDirectionsUrl,
  CLAIM_STATUS,
  clamp,
  clamp01,
  computeClockOffset,
  computeDispatchStats,
  computeLandingImpact,
  computeRemainingRatio,
  easeInOutCubic,
  estimateEventWaste,
  formatClaimBreakdown,
  formatClaimDishes,
  formatCompactDistance,
  formatCountdown,
  formatDistance,
  formatRelativeSync,
  formatShortTime,
  formatStatusLabel,
  formatTimestamp,
  getHostActiveBatches,
  getHostClaimedItems,
  getHostExpiredBatches,
  getHostPastDeliveries,
  getSafetyUrgency,
  getVolunteerActiveBatches,
  getVolunteerPastOrders,
  hasValidCoords,
  hasVolunteerActiveClaim,
  haversineKm,
  isClaimTimerCritical,
  isExpiringCandidate,
  isPickableBatch,
  pluralizeTrays,
  prefersReducedMotion,
  requestCurrentLocation,
  resolveAppRoute,
  roundCoord,
  shortArnId,
  smoothstep,
  validateHostItemRows,
} from "../src/utils/core.js";

describe("frontend geo utilities", () => {
  it("validates coordinate ranges, Null Island, and types", () => {
    assert.equal(hasValidCoords({ lat: 28.6139, lng: 77.209 }), true);
    assert.equal(hasValidCoords({ lat: -90, lng: 180 }), true);
    assert.equal(hasValidCoords({ lat: 90, lng: -180 }), true);
    for (const bad of [null, undefined, {}, { lat: 0, lng: 0 }, { lat: 90.1, lng: 0 }, { lat: -90.1, lng: 0 }, { lat: 28, lng: 181 }, { lat: "28.6", lng: 77.2 }, { lat: Number.NaN, lng: 77.2 }]) {
      assert.equal(hasValidCoords(bad), false);
    }
  });

  it("rounds coordinates to 6 decimals and normalizes -0", () => {
    assert.equal(roundCoord(28.6139391234), 28.613939);
    assert.equal(Object.is(roundCoord(-0.0000001), 0), true);
    assert.equal(roundCoord(Number.NaN), null);
    assert.equal(roundCoord("28.6"), null);
  });

  it("computes haversine distances accurately and symmetrically", () => {
    const cp = { lat: 28.6315, lng: 77.2197 };
    const chhatarpur = { lat: 28.5041, lng: 77.1846 };
    const d1 = haversineKm(cp, chhatarpur);
    const d2 = haversineKm(chhatarpur, cp);
    assert.ok(d1 > 14 && d1 < 15);
    assert.ok(Math.abs(d1 - d2) < 1e-9);
    assert.equal(haversineKm(cp, cp), 0);
  });

  it("formats distances across meter, decimal-km, integer-km, and invalid cases", () => {
    assert.equal(formatCompactDistance(0.002), "10 m");
    assert.equal(formatCompactDistance(0.453), "450 m");
    assert.equal(formatCompactDistance(1.84), "1.8 km");
    assert.equal(formatCompactDistance(14.6), "15 km");
    assert.equal(formatCompactDistance(-1), "");
    assert.equal(formatDistance(0.002), "10 m away");
    assert.equal(formatDistance(0.453), "450 m away");
    assert.equal(formatDistance(2.14), "2.1 km away");
    assert.equal(formatDistance(9.94), "9.9 km away");
    assert.equal(formatDistance(14.6), "15 km away");
    assert.equal(formatDistance(-1), "");
    assert.equal(formatDistance(Number.NaN), "");
  });

  it("builds official Google Maps Directions links only for valid coordinates", () => {
    assert.equal(buildMapsDirectionsUrl(28.6139, 77.209), "https://www.google.com/maps/dir/?api=1&destination=28.6139%2C77.209");
    assert.equal(buildMapsDirectionsUrl(0, 0), null);
    assert.equal(buildMapsDirectionsUrl(null, 77.2), null);
  });
});

describe("frontend time utilities", () => {
  it("formats countdowns across expired, MM:SS, Mm SSs, and Hh MMm ranges", () => {
    assert.equal(formatCountdown(0), "Expired");
    assert.equal(formatCountdown(-500), "Expired");
    assert.equal(formatCountdown(1500), "00:02");
    assert.equal(formatCountdown(84000), "01:24");
    assert.equal(formatCountdown(14 * 60 * 1000 + 32 * 1000), "14m 32s");
    assert.equal(formatCountdown(75 * 60 * 1000), "1h 15m");
    assert.equal(formatCountdown(Number.NaN), "--:--");
  });

  it("computes clamped progress ratios, timestamps, relative sync, and clock offset", () => {
    assert.equal(computeRemainingRatio(1000, 2000, 1250), 0.75);
    assert.equal(computeRemainingRatio(1000, 2000, 500), 1);
    assert.equal(computeRemainingRatio(1000, 2000, 2500), 0);
    assert.equal(computeRemainingRatio(2000, 1000, 1500), 0);
    assert.equal(computeRemainingRatio(null, 2000, 1500), 0);

    assert.equal(formatTimestamp(null), "--");
    assert.notEqual(formatTimestamp(Date.now()), "--");
    assert.equal(formatShortTime(null), "");
    assert.notEqual(formatShortTime(Date.now()), "");
    assert.equal(formatRelativeSync(null, 5000), "Syncing...");
    assert.equal(formatRelativeSync(4500, 5000), "Synced just now");
    assert.equal(formatRelativeSync(6000, 5000), "Synced just now");
    assert.equal(formatRelativeSync(5000, 17000), "Synced 12s ago");
    assert.equal(formatRelativeSync(1000, 125000), "Synced 2m ago");
    assert.equal(computeClockOffset("bad"), 0);
    assert.equal(typeof computeClockOffset(Date.now() + 500), "number");
  });
});

describe("frontend batch, stats, sorting, urgency, and host form utilities", () => {
  const sampleBatches = [
    { batchId: "b1", status: BATCH_STATUS.OPEN, expired: false, traysAvailable: 10, traysClaimed: 0, traysCheckedIn: 0, traysDelivered: 0, createdAt: 100, expiresAt: 5000 },
    { batchId: "b2", status: BATCH_STATUS.PARTIALLY_CLAIMED, expired: false, traysAvailable: 4, traysClaimed: 6, traysCheckedIn: 2, traysDelivered: 4, createdAt: 200, expiresAt: 3000 },
    { batchId: "b3", status: BATCH_STATUS.DELIVERED, expired: false, traysAvailable: 0, traysClaimed: 0, traysCheckedIn: 0, traysDelivered: 8, createdAt: 300, expiresAt: 4000 },
    { batchId: "b4", status: BATCH_STATUS.EXPIRED, expired: true, traysAvailable: 0, traysClaimed: 0, traysCheckedIn: 0, traysDelivered: 0, createdAt: 250, expiresAt: 1000 },
    { batchId: "b5", status: BATCH_STATUS.PARTIALLY_DELIVERED, expired: true, traysAvailable: 0, traysClaimed: 0, traysCheckedIn: 0, traysDelivered: 6, createdAt: 350, expiresAt: 2000 },
  ];

  it("computes dispatch impact stats accurately across all statuses", () => {
    assert.deepEqual(computeDispatchStats(sampleBatches), {
      openNow: 2,
      traysAvailable: 14,
      inTransitTrays: 8,
      traysRescued: 18,
    });
  });

  it("filters Active volunteer feed and extracts volunteer-scoped Past Orders accurately", () => {
    const richBatches = [
      { batchId: "open-1", status: BATCH_STATUS.OPEN, expired: false, traysAvailable: 10, createdAt: 100, expiresAt: 5000, claimsList: [] },
      {
        batchId: "partial-mine",
        status: BATCH_STATUS.PARTIALLY_CLAIMED,
        expired: false,
        traysAvailable: 4,
        createdAt: 200,
        expiresAt: 3000,
        claimsList: [
          { claimId: "c1", volunteerId: "vol-priya", status: CLAIM_STATUS.DELIVERED, deliveredAt: 900, traysCount: 6 },
          { claimId: "c2", volunteerId: "vol-rohan", status: CLAIM_STATUS.CLAIMED, traysCount: 4 },
        ],
      },
      {
        batchId: "claimed-other",
        status: BATCH_STATUS.CLAIMED,
        expired: false,
        traysAvailable: 0,
        createdAt: 250,
        expiresAt: 4000,
        claimsList: [{ claimId: "c3", volunteerId: "vol-rohan", status: CLAIM_STATUS.CLAIMED, traysCount: 8 }],
      },
      {
        batchId: "expired-checkedin-mine",
        status: BATCH_STATUS.CHECKED_IN,
        expired: true,
        traysAvailable: 0,
        createdAt: 280,
        expiresAt: 1000,
        claimsList: [{ claimId: "c4", volunteerId: "vol-priya", status: CLAIM_STATUS.CHECKED_IN, traysCount: 5 }],
      },
      {
        batchId: "delivered-both",
        status: BATCH_STATUS.DELIVERED,
        expired: false,
        traysAvailable: 0,
        createdAt: 300,
        expiresAt: 4500,
        claimsList: [
          { claimId: "c5", volunteerId: "vol-priya", status: CLAIM_STATUS.DELIVERED, deliveredAt: 1200, traysCount: 3 },
          { claimId: "c6", volunteerId: "vol-rohan", status: CLAIM_STATUS.DELIVERED, deliveredAt: 1300, traysCount: 5 },
        ],
      },
      { batchId: "legacy-open", isLegacy: true, status: BATCH_STATUS.OPEN, expired: false, traysAvailable: 5, createdAt: 400, expiresAt: 6000, claimsList: [] },
    ];

    assert.equal(hasVolunteerActiveClaim(richBatches[3], "vol-priya"), true);
    assert.equal(hasVolunteerActiveClaim(richBatches[3], "vol-rohan"), false);
    assert.equal(hasVolunteerActiveClaim(richBatches[1], "vol-priya"), false);

    assert.deepEqual(
      getVolunteerActiveBatches({ batches: richBatches, volunteerId: "vol-priya", sortMode: "newest", distanceMap: new Map() }).map((b) => b.batchId),
      ["expired-checkedin-mine", "partial-mine", "open-1"]
    );
    assert.deepEqual(
      getVolunteerActiveBatches({ batches: richBatches, volunteerId: "vol-rohan", sortMode: "newest", distanceMap: new Map() }).map((b) => b.batchId),
      ["claimed-other", "partial-mine", "open-1"]
    );
    assert.deepEqual(
      getVolunteerActiveBatches({
        batches: richBatches,
        volunteerId: "vol-priya",
        sortMode: "nearest",
        distanceMap: new Map([["open-1", 1.2], ["partial-mine", 4.5]]),
      }).map((b) => b.batchId),
      ["open-1", "partial-mine", "expired-checkedin-mine"]
    );
    assert.deepEqual(
      getVolunteerActiveBatches({ batches: richBatches, volunteerId: "vol-priya", sortMode: "expiring", distanceMap: new Map() }).map((b) => b.batchId),
      ["partial-mine", "open-1", "expired-checkedin-mine"]
    );

    const priyaPast = getVolunteerPastOrders(richBatches, "vol-priya");
    assert.deepEqual(priyaPast.map((o) => `${o.batch.batchId}:${o.claim.claimId}`), ["delivered-both:c5", "partial-mine:c1"]);
    assert.deepEqual(getVolunteerPastOrders(richBatches, "vol-rohan").map((o) => o.claim.claimId), ["c6"]);
    assert.deepEqual(getVolunteerPastOrders(richBatches, "vol-new"), []);
    assert.deepEqual(getVolunteerPastOrders(richBatches, "   "), []);
  });

  it("filters and sorts Host Portal Active, Claimed, Past Deliveries, and Expired tabs accurately", () => {
    const hostBatches = [
      { batchId: "a-old", status: BATCH_STATUS.OPEN, expired: false, traysAvailable: 8, createdAt: 100, expiresAt: 5000, claimsList: [] },
      {
        batchId: "a-partial",
        status: BATCH_STATUS.PARTIALLY_CLAIMED,
        expired: false,
        traysAvailable: 4,
        createdAt: 300,
        expiresAt: 6000,
        claimsList: [
          { claimId: "c-late", volunteerId: "vol-rohan", status: CLAIM_STATUS.CLAIMED, claimExpiresAt: 4000, traysCount: 4 },
          { claimId: "c-soon", volunteerId: "vol-priya", status: CLAIM_STATUS.CLAIMED, claimExpiresAt: 2000, traysCount: 3 },
          { claimId: "c-in", volunteerId: "vol-aarav", status: CLAIM_STATUS.CHECKED_IN, checkedInAt: 1500, traysCount: 2 },
          { claimId: "c-done1", volunteerId: "vol-meera", status: CLAIM_STATUS.DELIVERED, deliveredAt: 1100, traysCount: 3 },
        ],
      },
      {
        batchId: "exp-1",
        status: BATCH_STATUS.EXPIRED,
        expired: true,
        traysAvailable: 0,
        createdAt: 150,
        expiresAt: 1800,
        claimsList: [],
      },
      {
        batchId: "exp-partial",
        status: BATCH_STATUS.PARTIALLY_DELIVERED,
        expired: true,
        traysAvailable: 0,
        createdAt: 200,
        expiresAt: 2400,
        claimsList: [
          { claimId: "c-done2", volunteerId: "vol-priya", status: CLAIM_STATUS.DELIVERED, deliveredAt: 2100, traysCount: 6 },
        ],
      },
      { batchId: "leg", isLegacy: true, status: BATCH_STATUS.OPEN, expired: false, traysAvailable: 5, createdAt: 900, expiresAt: 9000, claimsList: [{ claimId: "c-leg", volunteerId: "vol-x", status: CLAIM_STATUS.CLAIMED }] },
    ];

    assert.equal(formatClaimBreakdown({ itemBreakdown: [{ name: "Paneer", qty: 8 }, { name: "Dal", qty: 3 }] }), "8× Paneer, 3× Dal");
    assert.equal(formatClaimBreakdown({ traysCount: 4 }), "");

    assert.deepEqual(getHostActiveBatches(hostBatches).map((b) => b.batchId), ["a-partial", "a-old"]);
    assert.deepEqual(getHostClaimedItems(hostBatches).map((x) => x.claim.claimId), ["c-soon", "c-late", "c-in"]);
    assert.deepEqual(getHostPastDeliveries(hostBatches).map((x) => x.claim.claimId), ["c-done2", "c-done1"]);
    assert.deepEqual(getHostExpiredBatches(hostBatches).map((b) => b.batchId), ["exp-partial", "exp-1"]);
    assert.deepEqual(getHostActiveBatches([]), []);
    assert.deepEqual(getHostClaimedItems([]), []);
  });

  it("evaluates pickability, expiry candidacy, and urgency thresholds for demo and standard modes", () => {
    assert.equal(isPickableBatch(sampleBatches[0]), true);
    assert.equal(isPickableBatch(sampleBatches[1]), true);
    assert.equal(isPickableBatch(sampleBatches[2]), false);
    assert.equal(isPickableBatch({ ...sampleBatches[0], isLegacy: true }), false);
    assert.equal(isPickableBatch({ ...sampleBatches[0], expired: true }), false);
    assert.equal(isExpiringCandidate(sampleBatches[0]), true);
    assert.equal(isExpiringCandidate(sampleBatches[3]), false);

    assert.equal(getSafetyUrgency(null, true), "normal");
    assert.equal(getSafetyUrgency(20000, true), "critical");
    assert.equal(getSafetyUrgency(45000, true), "urgent");
    assert.equal(getSafetyUrgency(80000, true), "normal");
    assert.equal(getSafetyUrgency(4 * 60 * 1000, false), "critical");
    assert.equal(getSafetyUrgency(14 * 60 * 1000, false), "urgent");
    assert.equal(getSafetyUrgency(20 * 60 * 1000, false), "normal");

    assert.equal(isClaimTimerCritical(null, true), false);
    assert.equal(isClaimTimerCritical(9000, true), true);
    assert.equal(isClaimTimerCritical(15000, true), false);
    assert.equal(isClaimTimerCritical(2 * 60 * 1000, false), true);
    assert.equal(isClaimTimerCritical(5 * 60 * 1000, false), false);
  });

  it("validates host item rows thoroughly", () => {
    const valid = validateHostItemRows([{ name: "Shahi Paneer", traysTotal: "12" }, { name: "Dal Makhani", traysTotal: "4" }]);
    assert.equal(valid.valid, true);
    assert.equal(valid.totalTrays, 16);

    assert.equal(validateHostItemRows([]).valid, false);
    assert.match(validateHostItemRows([{ name: "   ", traysTotal: "5" }]).error, /needs a name/);
    assert.match(validateHostItemRows([{ name: "x".repeat(81), traysTotal: "5" }]).error, /80 characters/);
    assert.match(validateHostItemRows([{ name: "Paneer", traysTotal: "5" }, { name: "paneer", traysTotal: "3" }]).error, /Duplicate/);
    assert.match(validateHostItemRows([{ name: "Dal", traysTotal: "0" }]).error, /whole number >= 1/);
    assert.match(validateHostItemRows([{ name: "Dal", traysTotal: "501" }]).error, /cannot exceed 500/);
  });

  it("formats status labels, tray plurals, claim dishes, and ARN suffixes", () => {
    assert.equal(formatStatusLabel(BATCH_STATUS.PARTIALLY_CLAIMED), "Partially Claimed");
    assert.equal(formatStatusLabel("CUSTOM_STATE"), "CUSTOM_STATE");
    assert.equal(pluralizeTrays(1), "tray");
    assert.equal(pluralizeTrays(2), "trays");
    assert.equal(formatClaimDishes({ itemBreakdown: [{ name: "Shahi Paneer", qty: 8 }, { name: "Dal Makhani", qty: 3 }] }), "8x Shahi Paneer, 3x Dal Makhani");
    assert.equal(formatClaimDishes({ traysCount: 1 }), "1 tray");
    assert.equal(formatClaimDishes({ traysCount: 5 }), "5 trays");
    assert.equal(shortArnId("arn:aws:states:ap-southeast-2:123456789012:execution:Expiry:abc123456789012345"), "...23456789012345");
    assert.equal(shortArnId("arn:aws:states:ap-southeast-2:123:execution:X:shortId"), "shortId");
    assert.equal(shortArnId(null), null);
    assert.equal(resolveAppRoute("/"), "/");
    assert.equal(resolveAppRoute("/app"), "/app");
    assert.equal(resolveAppRoute("/app/sub"), "/app");
    assert.equal(resolveAppRoute("/unknown"), "/");
    assert.equal(resolveAppRoute(null), "/");
  });

  it("computes landing impact stats from live batches and estimates event waste", () => {
    const impact = computeLandingImpact([
      { batchId: "1", status: BATCH_STATUS.OPEN, expired: false, traysTotal: 16, traysAvailable: 12, traysDelivered: 0, traysCheckedIn: 4 },
      { batchId: "2", status: BATCH_STATUS.DELIVERED, expired: false, traysTotal: 10, traysAvailable: 0, traysDelivered: 10, traysCheckedIn: 0 },
      { batchId: "3", status: BATCH_STATUS.EXPIRED, expired: true, traysTotal: 8, traysAvailable: 0, traysDelivered: 0, traysCheckedIn: 0 },
      { batchId: "4", status: BATCH_STATUS.PARTIALLY_DELIVERED, expired: true, traysTotal: 16, traysAvailable: 0, traysDelivered: 11, traysCheckedIn: 0 },
    ]);
    assert.equal(impact.traysRescued, 21);
    assert.equal(impact.traysExpired, 13);
    assert.equal(impact.traysOpen, 12);
    assert.equal(impact.estimatedMealsGiven, 315);
    assert.equal(impact.estimatedMealsLost, 195);
    assert.equal(impact.openBatch.batchId, "1");

    const est = estimateEventWaste({ eventType: "wedding", guests: 300 });
    assert.equal(est.surplusMeals, 45);
    assert.equal(est.surplusTrays, 3);
    assert.equal(est.co2Kg, 39);
    assert.equal(estimateEventWaste({ eventType: "corporate", guests: 100 }).surplusMeals, 12);
  });

  it("evaluates shared math curves and Node-safe prefersReducedMotion", () => {
    assert.equal(clamp(-5, 0, 10), 0);
    assert.equal(clamp(15, 0, 10), 10);
    assert.equal(clamp(4, 0, 10), 4);
    assert.equal(clamp01(-0.2), 0);
    assert.equal(clamp01(1.4), 1);
    assert.equal(smoothstep(0), 0);
    assert.equal(smoothstep(0.5), 0.5);
    assert.equal(smoothstep(1), 1);
    assert.equal(easeInOutCubic(0), 0);
    assert.equal(easeInOutCubic(0.5), 0.5);
    assert.equal(easeInOutCubic(1), 1);
    assert.equal(prefersReducedMotion(), false);
  });

  it("handles boundary values for countdown, distance, sync age, estimator clamping, and host rows", () => {
    assert.equal(formatCountdown(9 * 60 * 1000 + 59 * 1000), "09:59");
    assert.equal(formatCountdown(10 * 60 * 1000), "10m 00s");
    assert.equal(formatCountdown(60 * 60 * 1000), "1h 00m");
    assert.equal(formatDistance(0), "10 m away");
    assert.equal(formatDistance(1), "1.0 km away");
    assert.equal(formatDistance(10), "10 km away");
    assert.equal(formatRelativeSync(1000, 2999), "Synced just now");
    assert.equal(formatRelativeSync(1000, 3000), "Synced 2s ago");
    assert.equal(formatRelativeSync(1000, 61000), "Synced 1m ago");

    assert.equal(estimateEventWaste({ eventType: "private", guests: 5 }).surplusMeals, 2);
    assert.equal(estimateEventWaste({ eventType: "unknown", guests: 5000 }).surplusMeals, 300);
    assert.equal(validateHostItemRows([{ name: "  Dal  ", traysTotal: "500" }]).valid, true);
    assert.equal(validateHostItemRows([{ name: "Dal", traysTotal: "abc" }]).valid, false);
    assert.equal(computeLandingImpact([]).totalBatches, 0);
  });

  it("handles requestCurrentLocation across unavailable, success, Null Island, and permission denied", async () => {
    const origGeo = globalThis.navigator?.geolocation;
    const setGeo = (geo) => Object.defineProperty(globalThis.navigator, "geolocation", { value: geo, configurable: true });
    try {
      setGeo(undefined);
      assert.equal((await requestCurrentLocation()).ok, false);

      setGeo({ getCurrentPosition: (ok) => ok({ coords: { latitude: 28.6139399, longitude: 77.2090211 } }) });
      const good = await requestCurrentLocation();
      assert.equal(good.ok, true);
      assert.deepEqual(good.coords, { lat: 28.61394, lng: 77.209021 });

      setGeo({ getCurrentPosition: (ok) => ok({ coords: { latitude: 0, longitude: 0 } }) });
      assert.equal((await requestCurrentLocation()).ok, false);

      setGeo({ getCurrentPosition: (_ok, err) => err({ message: "Denied" }) });
      const denied = await requestCurrentLocation();
      assert.equal(denied.ok, false);
      assert.equal(denied.error, "Denied");
    } finally {
      setGeo(origGeo);
    }
  });
});
