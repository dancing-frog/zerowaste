import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getAuthContext,
  parseCognitoGroups,
  requireAuth,
  requireGroup,
  ROLE_GROUPS,
} from "../src/lib/auth.mjs";
import {
  BATCH_STATUS,
  buildAlertDishLines,
  buildClaimRefundUpdateParams,
  buildFoodSummary,
  buildMapsDirectionsUrl,
  CLAIM_STATUS,
  createHistoryEntry,
  deriveBatchStatus,
  errorResponse,
  formatBatch,
  formatVolunteerClaimPayload,
  HISTORY_EVENT,
  isBatchExpired,
  isMultiItemBatch,
  json,
  orderBatchItemIds,
  parseClaimAction,
  parseJsonBody,
  parsePickupCode,
  parseVolunteerAction,
  pluralizeTrays,
  stripHostFields,
  validateBatchItems,
  validateClaimItems,
  validateCoordinates,
} from "../src/lib/domain.mjs";

describe("request parsing and input validation", () => {
  it("parses JSON bodies including base64-encoded payloads and rejects non-objects", () => {
    assert.deepEqual(parseJsonBody({ body: '{"a":1}' }), { data: { a: 1 } });
    const b64 = Buffer.from('{"ok":true}', "utf8").toString("base64");
    assert.deepEqual(parseJsonBody({ body: b64, isBase64Encoded: true }), { data: { ok: true } });
    for (const bad of [{}, { body: "" }, { body: "{bad" }, { body: "[1,2]" }, { body: "null" }, { body: '"str"' }, { body: "42" }]) {
      assert.ok(parseJsonBody(bad).error);
    }
  });

  it("parses volunteer and claim actions without requiring volunteerId in request body", () => {
    const vOk = parseVolunteerAction({
      pathParameters: { batchId: " b-1 " },
      body: JSON.stringify({ volunteerId: "ignored-spoof", extra: 9 }),
    });
    assert.equal(vOk.batchId, "b-1");
    assert.equal(vOk.data.extra, 9);
    assert.equal("volunteerId" in vOk, false);

    assert.ok(parseVolunteerAction({ pathParameters: {}, body: '{"extra":1}' }).error);
    assert.ok(parseVolunteerAction({ pathParameters: { batchId: "  " }, body: '{"extra":1}' }).error);
    assert.ok(parseVolunteerAction({ pathParameters: { batchId: "b-1" }, body: "{bad" }).error);

    const cOk = parseClaimAction({
      pathParameters: { batchId: "b-1" },
      body: JSON.stringify({ claimId: " clm_abc " }),
    });
    assert.equal(cOk.claimId, "clm_abc");
    assert.ok(parseClaimAction({ pathParameters: { batchId: "b-1" }, body: "{}" }).error);
    assert.ok(parseClaimAction({ pathParameters: { batchId: "b-1" }, body: '{"claimId":" "}' }).error);
  });

  it("parses Cognito JWT groups across array and API Gateway HTTP API v2 string formats", () => {
    assert.deepEqual(parseCognitoGroups(["Hosts"]), ["Hosts"]);
    assert.deepEqual(parseCognitoGroups("[Hosts]"), ["Hosts"]);
    assert.deepEqual(parseCognitoGroups("[Hosts Volunteers]"), ["Hosts", "Volunteers"]);
    assert.deepEqual(parseCognitoGroups("Hosts,Volunteers"), ["Hosts", "Volunteers"]);
    assert.deepEqual(parseCognitoGroups("[]"), []);
    assert.deepEqual(parseCognitoGroups(""), []);
    assert.deepEqual(parseCognitoGroups(null), []);

    assert.equal(getAuthContext({}), null);
    assert.equal(requireAuth({}).ok, false);
    assert.equal(requireAuth({}).response.statusCode, 401);

    const hostEvt = {
      requestContext: { authorizer: { jwt: { claims: { sub: "s-1", "cognito:username": "demo-host", email: "Host@Example.ORG", "cognito:groups": "[Hosts]" } } } },
    };
    const ctx = getAuthContext(hostEvt);
    assert.equal(ctx.username, "demo-host");
    assert.equal(ctx.email, "host@example.org");
    assert.equal(ctx.isHost, true);
    assert.equal(ctx.isVolunteer, false);
    assert.equal(requireGroup(hostEvt, ROLE_GROUPS.HOSTS).ok, true);
    const forbidden = requireGroup(hostEvt, ROLE_GROUPS.VOLUNTEERS);
    assert.equal(forbidden.ok, false);
    assert.equal(forbidden.response.statusCode, 403);
  });

  it("validates 4-digit pickup PIN strings strictly", () => {
    assert.deepEqual(parsePickupCode(" 0421 "), { pickupCode: "0421" });
    assert.deepEqual(parsePickupCode("0000"), { pickupCode: "0000" });
    assert.deepEqual(parsePickupCode("9999"), { pickupCode: "9999" });
    for (const bad of ["", "123", "12345", "12a4", "abcd", 1234, null, undefined]) {
      assert.ok(parsePickupCode(bad).error);
    }
  });

  it("validates coordinate bounds, types, Null Island, and 6-decimal rounding", () => {
    assert.deepEqual(validateCoordinates(28.6139391234, 77.2090219876), { lat: 28.613939, lng: 77.209022 });
    assert.deepEqual(validateCoordinates(-90, 180), { lat: -90, lng: 180 });
    assert.deepEqual(validateCoordinates(90, -180), { lat: 90, lng: -180 });
    assert.deepEqual(validateCoordinates(-0.0000001, 77.2), { lat: 0, lng: 77.2 });
    assert.equal(Object.is(validateCoordinates(-0.0000001, 77.2).lat, 0), true);

    for (const [lat, lng] of [
      [0, 0],
      [0.0000001, -0.0000001],
      [90.001, 77],
      [-90.001, 77],
      [28, 180.001],
      [28, -180.001],
      ["28.6", 77.2],
      [28.6, "77.2"],
      [null, 77.2],
      [28.6, undefined],
      [true, 77.2],
      [Number.NaN, 77.2],
      [Number.POSITIVE_INFINITY, 77.2],
    ]) {
      assert.ok(validateCoordinates(lat, lng).errors, `expected error for (${lat}, ${lng})`);
    }
  });

  it("validates batch items including caps, duplicates, name length, and integer quantities", () => {
    const ok = validateBatchItems([
      { name: " Shahi Paneer ", traysTotal: 12 },
      { name: "Dal Makhani", traysTotal: 4 },
    ]);
    assert.equal(ok.totalTrays, 16);
    assert.deepEqual(ok.items, [
      { name: "Shahi Paneer", traysTotal: 12 },
      { name: "Dal Makhani", traysTotal: 4 },
    ]);

    assert.equal(validateBatchItems([{ name: "Feast", traysTotal: 500 }]).totalTrays, 500);
    assert.equal(validateBatchItems(Array.from({ length: 15 }, (_, i) => ({ name: `D${i}`, traysTotal: 1 }))).totalTrays, 15);

    assert.ok(validateBatchItems([]).errors);
    assert.ok(validateBatchItems(null).errors);
    assert.ok(validateBatchItems(["not-obj"]).errors);
    assert.ok(validateBatchItems([{ name: "   ", traysTotal: 2 }]).errors);
    assert.ok(validateBatchItems([{ name: "a".repeat(81), traysTotal: 2 }]).errors);
    assert.ok(validateBatchItems([{ name: "Paneer", traysTotal: 2 }, { name: " paneer ", traysTotal: 3 }]).errors);
    assert.ok(validateBatchItems([{ name: "Dal", traysTotal: 0 }]).errors);
    assert.ok(validateBatchItems([{ name: "Dal", traysTotal: -2 }]).errors);
    assert.ok(validateBatchItems([{ name: "Dal", traysTotal: 1.5 }]).errors);
    assert.ok(validateBatchItems([{ name: "Dal", traysTotal: "5" }]).errors);
    assert.ok(validateBatchItems([{ name: "Dal", traysTotal: 501 }]).errors);
    assert.ok(validateBatchItems(Array.from({ length: 16 }, (_, i) => ({ name: `D${i}`, traysTotal: 1 }))).errors);
  });

  it("validates partial claim items and rejects duplicates or invalid quantities", () => {
    const ok = validateClaimItems([{ itemId: " item_1 ", qty: 8 }, { itemId: "item_2", qty: 3 }]);
    assert.equal(ok.totalQty, 11);
    assert.deepEqual(ok.items, [{ itemId: "item_1", qty: 8 }, { itemId: "item_2", qty: 3 }]);

    for (const bad of [
      [],
      null,
      ["bad"],
      [{ itemId: "", qty: 1 }],
      [{ itemId: "item_1", qty: 1 }, { itemId: "item_1", qty: 2 }],
      [{ itemId: "item_1", qty: 0 }],
      [{ itemId: "item_1", qty: -1 }],
      [{ itemId: "item_1", qty: 1.5 }],
      [{ itemId: "item_1", qty: "2" }],
      Array.from({ length: 16 }, (_, i) => ({ itemId: `item_${i}`, qty: 1 })),
    ]) {
      assert.ok(validateClaimItems(bad).error);
    }
  });
});

describe("domain responses, formatting, status derivation, and update builders", () => {
  it("builds JSON responses and strips only pickupCode in stripHostFields", () => {
    const raw = { batchId: "b-1", pickupCode: "4829", lat: 28.6, lng: 77.2, venueName: "Hall" };
    const pub = stripHostFields(raw);
    assert.equal("pickupCode" in pub, false);
    assert.equal(pub.lat, 28.6);
    assert.equal(pub.lng, 77.2);
    assert.equal(stripHostFields(null), null);

    const okRes = json(201, { ok: true });
    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(okRes.body), { ok: true });
    assert.deepEqual(JSON.parse(errorResponse(400, "Bad").body), { error: "Bad" });
    assert.deepEqual(JSON.parse(errorResponse(400, "Bad", ["d1"]).body), { error: "Bad", details: ["d1"] });
  });

  it("builds Google Maps URLs, food summaries, tray labels, and ordered item IDs", () => {
    assert.equal(buildMapsDirectionsUrl(28.613939, 77.209022), "https://www.google.com/maps/dir/?api=1&destination=28.613939%2C77.209022");
    assert.equal(buildMapsDirectionsUrl(null, 77.2), null);
    assert.equal(buildMapsDirectionsUrl("28.6", 77.2), null);
    assert.equal(buildFoodSummary([{ name: "Shahi Paneer", traysTotal: 12 }, { name: "Dal Makhani", traysTotal: 4 }]), "12x Shahi Paneer, 4x Dal Makhani");
    assert.equal(buildFoodSummary([]), "");
    assert.equal(pluralizeTrays(1), "tray");
    assert.equal(pluralizeTrays(0), "trays");
    assert.equal(pluralizeTrays(4), "trays");
    assert.deepEqual(orderBatchItemIds({ item_1: {}, item_2: {}, item_3: {} }, ["item_2", "missing", "item_1"]), ["item_2", "item_1", "item_3"]);
    assert.deepEqual(orderBatchItemIds({ a: {}, b: {} }, null), ["a", "b"]);
  });

  it("derives all 7 batch statuses including post-expiry check-in and partial delivery edge cases", () => {
    const cases = [
      [{ traysTotal: 16, traysAvailable: 16, expired: false, traysDelivered: 0, hasClaimed: false, hasCheckedIn: false }, BATCH_STATUS.OPEN],
      [{ traysTotal: 16, traysAvailable: 5, expired: false, traysDelivered: 0, hasClaimed: true, hasCheckedIn: false }, BATCH_STATUS.PARTIALLY_CLAIMED],
      [{ traysTotal: 16, traysAvailable: 0, expired: false, traysDelivered: 0, hasClaimed: true, hasCheckedIn: false }, BATCH_STATUS.CLAIMED],
      [{ traysTotal: 16, traysAvailable: 0, expired: false, traysDelivered: 5, hasClaimed: false, hasCheckedIn: true }, BATCH_STATUS.CHECKED_IN],
      [{ traysTotal: 16, traysAvailable: 0, expired: true, traysDelivered: 5, hasClaimed: false, hasCheckedIn: true }, BATCH_STATUS.CHECKED_IN],
      [{ traysTotal: 16, traysAvailable: 0, expired: true, traysDelivered: 11, hasClaimed: false, hasCheckedIn: false }, BATCH_STATUS.PARTIALLY_DELIVERED],
      [{ traysTotal: 16, traysAvailable: 0, expired: true, traysDelivered: 0, hasClaimed: false, hasCheckedIn: false }, BATCH_STATUS.EXPIRED],
      [{ traysTotal: 16, traysAvailable: 0, expired: false, traysDelivered: 16, hasClaimed: false, hasCheckedIn: false }, BATCH_STATUS.DELIVERED],
      [{ traysTotal: 16, traysAvailable: 0, expired: true, traysDelivered: 16, hasClaimed: false, hasCheckedIn: false }, BATCH_STATUS.DELIVERED],
    ];
    for (const [input, expected] of cases) {
      assert.equal(deriveBatchStatus(input), expected);
    }
  });

  it("formats multi-item batches with sorted claims, item breakdowns, and pickupCode privacy", () => {
    const raw = {
      batchId: "b-multi",
      venueName: "Royal Hall",
      pickupCode: "7777",
      traysTotal: 16,
      traysAvailable: 5,
      expired: false,
      expiresAt: 200000,
      itemOrder: ["item_2", "item_1"],
      items: {
        item_1: { itemId: "item_1", name: "Shahi Paneer", traysTotal: 12, traysAvailable: 4 },
        item_2: { itemId: "item_2", name: "Dal Makhani", traysTotal: 4, traysAvailable: 1 },
      },
      claims: {
        clm_late: { claimId: "clm_late", volunteerId: "vol-2", items: { item_1: 2 }, traysCount: 2, status: CLAIM_STATUS.DELIVERED, claimedAt: 2000 },
        clm_early: { claimId: "clm_early", volunteerId: "vol-1", items: { item_1: 6, item_2: 3 }, traysCount: 9, status: CLAIM_STATUS.CLAIMED, claimedAt: 1000 },
      },
    };

    assert.equal(isMultiItemBatch(raw), true);
    assert.equal(isBatchExpired(raw, 100000), false);
    assert.equal(isBatchExpired(raw, 200000), true);
    assert.equal(isBatchExpired({ expired: true, expiresAt: 999999 }, 1), true);

    const pub = formatBatch(raw);
    assert.equal("pickupCode" in pub, false);
    assert.equal(pub.status, BATCH_STATUS.PARTIALLY_CLAIMED);
    assert.deepEqual(pub.itemsList.map((i) => i.itemId), ["item_2", "item_1"]);
    assert.deepEqual(pub.claimsList.map((c) => c.claimId), ["clm_early", "clm_late"]);
    assert.equal(pub.traysClaimed, 9);
    assert.equal(pub.traysDelivered, 2);
    assert.deepEqual(pub.claimsList[0].itemBreakdown, [
      { itemId: "item_2", name: "Dal Makhani", qty: 3 },
      { itemId: "item_1", name: "Shahi Paneer", qty: 6 },
    ]);

    const host = formatBatch(raw, { includeHostFields: true });
    assert.equal(host.pickupCode, "7777");

    const volPayload = formatVolunteerClaimPayload(raw, "clm_early");
    assert.equal("pickupCode" in volPayload.batch, false);
    assert.equal(volPayload.claim.claimId, "clm_early");
  });

  it("formats legacy rows safely across statuses and builds alert dish lines", () => {
    for (const [status, key] of [[BATCH_STATUS.DELIVERED, "traysDelivered"], [BATCH_STATUS.CHECKED_IN, "traysCheckedIn"], [BATCH_STATUS.CLAIMED, "traysClaimed"]]) {
      const f = formatBatch({ batchId: "leg", foodSummary: "Rice", traysTotal: 5, traysAvailable: 0, status, pickupCode: "1111" });
      assert.equal(f.isLegacy, true);
      assert.equal("pickupCode" in f, false);
      assert.equal(f[key], 5);
    }

    assert.deepEqual(buildAlertDishLines({}, [{ name: "Paneer", qty: 1 }, { name: "Dal", qty: 3 }]), [
      "Released Dishes:",
      "- Paneer: 1 tray",
      "- Dal: 3 trays",
    ]);
    assert.deepEqual(buildAlertDishLines({ foodSummary: "20x Rice" }), ["Food Summary: 20x Rice"]);
    assert.deepEqual(buildAlertDishLines({}), []);
  });

  it("builds atomic claim refund DynamoDB update params for both cancel and no-show modes", () => {
    const cancelParams = buildClaimRefundUpdateParams({
      tableName: "FoodBatches",
      batchId: "b-1",
      claimId: "clm_1",
      volunteerId: "vol-1",
      refundItems: [{ itemId: "item_1", qty: 8 }, { itemId: "item_2", qty: 3 }],
      traysCount: 11,
      nextStatus: CLAIM_STATUS.CANCELLED,
      timestampField: "cancelledAt",
      historyEntry: createHistoryEntry({ event: HISTORY_EVENT.CANCELLED, at: 5000, actor: "vol-1", note: "Cancelled" }),
      now: 5000,
    });
    assert.equal(cancelParams.TableName, "FoodBatches");
    assert.match(cancelParams.UpdateExpression, /#items\.#i0\.traysAvailable = #items\.#i0\.traysAvailable \+ :q0/);
    assert.match(cancelParams.UpdateExpression, /cancelledAt = :now/);
    assert.doesNotMatch(cancelParams.ConditionExpression, /claimedAt/);

    const noShowParams = buildClaimRefundUpdateParams({
      tableName: "FoodBatches",
      batchId: "b-1",
      claimId: "clm_1",
      volunteerId: "vol-1",
      claimedAt: 1000,
      refundItems: [{ itemId: "item_1", qty: 4 }],
      traysCount: 4,
      nextStatus: CLAIM_STATUS.AUTO_RELEASED,
      timestampField: "releasedAt",
      historyEntry: createHistoryEntry({ event: HISTORY_EVENT.AUTO_RELEASED_NOSHOW, at: 21000, actor: "system", note: "Timeout" }),
      now: 21000,
    });
    assert.match(noShowParams.ConditionExpression, /#claims\.#claimId\.claimedAt = :claimedAt/);
    assert.equal(noShowParams.ExpressionAttributeValues[":claimedAt"], 1000);
    assert.match(noShowParams.UpdateExpression, /releasedAt = :now/);

    const emptyRefund = buildClaimRefundUpdateParams({
      tableName: "FoodBatches",
      batchId: "b-1",
      claimId: "clm_2",
      volunteerId: "vol-1",
      refundItems: [],
      traysCount: 0,
      nextStatus: CLAIM_STATUS.CANCELLED,
      timestampField: "cancelledAt",
      historyEntry: createHistoryEntry({ event: HISTORY_EVENT.CANCELLED, at: 5000, actor: "vol-1", note: "Empty" }),
      now: 5000,
    });
    assert.equal("#items" in emptyRefund.ExpressionAttributeNames, false);
  });

  it("handles boundary edge cases in formatBatch, buildAlertDishLines, deriveBatchStatus, and base64 parsing", () => {
    const badB64 = Buffer.from("{bad-json", "utf8").toString("base64");
    assert.ok(parseJsonBody({ body: badB64, isBase64Encoded: true }).error);
    assert.equal(Object.is(validateCoordinates(28.6, -0.0000001).lng, 0), true);

    assert.equal(
      deriveBatchStatus({ traysTotal: 0, traysAvailable: 0, expired: false, traysDelivered: 0, hasClaimed: false, hasCheckedIn: false }),
      BATCH_STATUS.OPEN
    );
    assert.equal(formatBatch(null), null);

    const multiNoClaims = formatBatch({
      batchId: "b-nc",
      traysTotal: 5,
      traysAvailable: 5,
      itemOrder: ["item_1"],
      items: { item_1: { itemId: "item_1", name: "Dal", traysTotal: 5, traysAvailable: 5 } },
      claims: null,
    });
    assert.deepEqual(multiNoClaims.claimsList, []);
    assert.equal(multiNoClaims.status, BATCH_STATUS.OPEN);
    assert.deepEqual(buildAlertDishLines(multiNoClaims), ["Available Dishes:", "- Dal: 5 trays"]);
  });
});
