import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// In-memory AWS SDK v3 mock harness (zero external deps, zero production-code changes).
const mockQueue = { ddb: [], sns: [], sfn: [], cognito: [] };
const calls = { ddb: [], sns: [], sfn: [], cognito: [] };

globalThis.__ZW_AWS_MOCK__ = {
  send(kind, cmd) {
    calls[kind].push(cmd);
    const next = mockQueue[kind].shift();
    if (typeof next === "function") return Promise.resolve(next(cmd));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next ?? {});
  },
};

function stubModuleSource(commandNames, clientExports) {
  const cmds = commandNames.map((n) => `export class ${n} { constructor(input) { this.input = input; this.name = "${n}"; } }`).join("\n");
  return `${cmds}\n${clientExports}\n`;
}

const VIRTUAL_STUBS = {
  "@aws-sdk/client-dynamodb": stubModuleSource([], `export class DynamoDBClient { constructor(c) { this.config = c; } }`),
  "@aws-sdk/lib-dynamodb": stubModuleSource(
    ["GetCommand", "PutCommand", "UpdateCommand", "QueryCommand"],
    `export class DynamoDBDocumentClient { static from() { return new DynamoDBDocumentClient(); } send(cmd) { return globalThis.__ZW_AWS_MOCK__.send("ddb", cmd); } }`
  ),
  "@aws-sdk/client-sns": stubModuleSource(
    ["PublishCommand", "SubscribeCommand"],
    `export class SNSClient { send(cmd) { return globalThis.__ZW_AWS_MOCK__.send("sns", cmd); } }`
  ),
  "@aws-sdk/client-sfn": stubModuleSource(
    ["StartExecutionCommand"],
    `export class SFNClient { send(cmd) { return globalThis.__ZW_AWS_MOCK__.send("sfn", cmd); } }`
  ),
  "@aws-sdk/client-cognito-identity-provider": stubModuleSource(
    ["AdminAddUserToGroupCommand"],
    `export class CognitoIdentityProviderClient { send(cmd) { return globalThis.__ZW_AWS_MOCK__.send("cognito", cmd); } }`
  ),
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in VIRTUAL_STUBS) return { url: `zwmock://${specifier}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("zwmock://")) {
      return { format: "module", source: VIRTUAL_STUBS[url.slice("zwmock://".length)], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { handler: healthHandler } = await import("../src/handlers/health.mjs");
const { handler: postConfirmationHandler } = await import("../src/handlers/postConfirmation.mjs");
const { handler: createBatchHandler } = await import("../src/handlers/createBatch.mjs");
const { handler: listBatchesHandler } = await import("../src/handlers/listBatches.mjs");
const { handler: claimBatchHandler } = await import("../src/handlers/claimBatch.mjs");
const { handler: checkinBatchHandler } = await import("../src/handlers/checkinBatch.mjs");
const { handler: deliverBatchHandler } = await import("../src/handlers/deliverBatch.mjs");
const { handler: cancelClaimHandler } = await import("../src/handlers/cancelClaim.mjs");
const { handler: subscribeAlertsHandler } = await import("../src/handlers/subscribeAlerts.mjs");
const { handler: releaseNoShowHandler } = await import("../src/handlers/releaseIfNoShow.mjs");
const { handler: expireBatchHandler } = await import("../src/handlers/expireBatch.mjs");

function jwtEvent(username, groups, extra = {}) {
  return {
    requestContext: {
      authorizer: {
        jwt: {
          claims: {
            sub: `sub-${username}`,
            "cognito:username": username,
            email: `${username}@example.test`,
            "cognito:groups": Array.isArray(groups) ? `[${groups.join(" ")}]` : groups,
          },
        },
      },
    },
    ...extra,
  };
}

const hostEvent = (extra = {}) => jwtEvent("demo-host", ["Hosts"], extra);
const volEvent = (username = "vol-priya", extra = {}) => jwtEvent(username, ["Volunteers"], extra);

function condError() {
  const err = new Error("Conditional check failed");
  err.name = "ConditionalCheckFailedException";
  return err;
}

function makeStoredBatch(overrides = {}) {
  const now = Date.now();
  return {
    batchId: "b-100",
    entityType: "BATCH",
    createdBy: "demo-host",
    venueName: "Royal Orchid Hall",
    foodSummary: "12x Shahi Paneer, 4x Dal Makhani",
    location: "Gate 2, Ring Road",
    lat: 28.613939,
    lng: 77.209022,
    items: {
      item_1: { itemId: "item_1", name: "Shahi Paneer", traysTotal: 12, traysAvailable: 12 },
      item_2: { itemId: "item_2", name: "Dal Makhani", traysTotal: 4, traysAvailable: 4 },
    },
    itemOrder: ["item_1", "item_2"],
    traysTotal: 16,
    traysAvailable: 16,
    status: "OPEN",
    expired: false,
    pickupCode: "4829",
    claims: {},
    demoMode: false,
    createdAt: now - 5000,
    expiresAt: now + 90 * 60 * 1000,
    ttl: Math.floor(now / 1000) + 7 * 86400,
    history: [{ event: "CREATED", at: now - 5000, actor: "demo-host", note: "Posted 16 trays" }],
    ...overrides,
  };
}

beforeEach(() => {
  for (const k of Object.keys(mockQueue)) { mockQueue[k].length = 0; calls[k].length = 0; }
  process.env.TABLE_NAME = "FoodBatches";
  process.env.ALERTS_TOPIC_ARN = "arn:aws:sns:ap-southeast-2:000000000000:ZeroWasteAlerts";
  process.env.EXPIRY_STATE_MACHINE_ARN = "arn:aws:states:ap-southeast-2:000000000000:stateMachine:Expiry";
  process.env.NOSHOW_STATE_MACHINE_ARN = "arn:aws:states:ap-southeast-2:000000000000:stateMachine:NoShow";
  process.env.AWS_REGION = "ap-southeast-2";
});

describe("Lambda handlers — health, postConfirmation, createBatch, listBatches, subscribeAlerts", () => {
  it("health returns 200 publicly with service, region, and table metadata", async () => {
    const res = await healthHandler();
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.status, "ok");
    assert.equal(body.service, "ZeroWaste API");
    assert.equal(body.region, "ap-southeast-2");
    assert.equal(body.table, "FoodBatches");
  });

  it("postConfirmation allowlists Hosts/Volunteers, defaults unknown roles to Volunteers, and skips forgot-password", async (t) => {
    const errSpy = t.mock.method(console, "error", () => {});

    mockQueue.cognito.push({});
    const hostEvt = { userPoolId: "ap-southeast-2_abc", userName: "new-host", triggerSource: "PostConfirmation_ConfirmSignUp", request: { userAttributes: { "custom:role": "Hosts" } } };
    assert.deepEqual(await postConfirmationHandler(hostEvt), hostEvt);
    assert.equal(calls.cognito[0].input.GroupName, "Hosts");

    mockQueue.cognito.push({});
    const badRoleEvt = { userPoolId: "ap-southeast-2_abc", userName: "sneaky-admin", triggerSource: "PostConfirmation_ConfirmSignUp", request: { userAttributes: { "custom:role": "Admins" } } };
    await postConfirmationHandler(badRoleEvt);
    assert.equal(calls.cognito[1].input.GroupName, "Volunteers");

    const resetEvt = { userPoolId: "ap-southeast-2_abc", userName: "new-host", triggerSource: "PostConfirmation_ConfirmForgotPassword", request: { userAttributes: {} } };
    await postConfirmationHandler(resetEvt);
    assert.equal(calls.cognito.length, 2);

    mockQueue.cognito.push(new Error("Cognito failure"));
    await assert.rejects(() => postConfirmationHandler(hostEvt), /Cognito failure/);
    assert.equal(errSpy.mock.callCount(), 1);
  });

  it("createBatch enforces Hosts role (401/403), stores createdBy, sends Maps SNS email, starts Expiry SFN, and returns pickupCode", async () => {
    assert.equal((await createBatchHandler({ body: "{}" })).statusCode, 401);
    assert.equal((await createBatchHandler(volEvent("vol-priya", { body: "{}" }))).statusCode, 403);

    mockQueue.ddb.push({});
    mockQueue.sns.push({ MessageId: "m-1" });
    mockQueue.sfn.push({ executionArn: "arn:aws:states:ap-southeast-2:000:execution:Expiry:e1" });

    const res = await createBatchHandler(
      hostEvent({
        body: JSON.stringify({
          venueName: "  Saffron Lawn  ",
          location: "  Sector 10 ",
          lat: 28.58194299,
          lng: 77.05881411,
          items: [{ name: "Shahi Paneer", traysTotal: 12 }, { name: "Dal Makhani", traysTotal: 4 }],
          demoMode: true,
        }),
      })
    );

    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.equal(body.batch.createdBy, "demo-host");
    assert.equal(body.batch.history[0].actor, "demo-host");
    assert.equal(body.batch.venueName, "Saffron Lawn");
    assert.equal(body.batch.lat, 28.581943);
    assert.equal(body.batch.lng, 77.058814);
    assert.match(body.batch.pickupCode, /^\d{4}$/);
    assert.equal(body.batch.expiresAt - body.batch.createdAt, 90000);
    assert.equal(body.expiryExecutionArn, "arn:aws:states:ap-southeast-2:000:execution:Expiry:e1");
    assert.equal(calls.ddb[0].name, "PutCommand");
    assert.match(calls.sns[0].input.Message, /https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=28\.581943%2C77\.058814/);
    assert.equal(JSON.parse(calls.sfn[0].input.input).waitSeconds, 90);
  });

  it("createBatch survives non-fatal SNS and Step Functions failures without crashing 201", async (t) => {
    const errSpy = t.mock.method(console, "error", () => {});
    mockQueue.ddb.push({});
    mockQueue.sns.push(new Error("SNS unavailable"));
    mockQueue.sfn.push(new Error("SFN throttled"));

    const res = await createBatchHandler(
      hostEvent({ body: JSON.stringify({ venueName: "Hall", lat: 28.6, lng: 77.2, items: [{ name: "Dal", traysTotal: 3 }] }) })
    );
    assert.equal(res.statusCode, 201);
    assert.equal(JSON.parse(res.body).expiryExecutionArn, null);
    assert.equal(errSpy.mock.callCount(), 2);
  });

  it("createBatch validates payload fields and handles DynamoDB 500 error", async (t) => {
    const errSpy = t.mock.method(console, "error", () => {});
    const bad = await createBatchHandler(
      hostEvent({ body: JSON.stringify({ venueName: "", foodSummary: 42, location: 9, safetyMinutes: -5, demoMode: "yes", lat: 0, lng: 0, items: [] }) })
    );
    assert.equal(bad.statusCode, 400);
    assert.ok(JSON.parse(bad.body).details.length >= 6);

    mockQueue.ddb.push(new Error("DDB down"));
    const fail = await createBatchHandler(
      hostEvent({ body: JSON.stringify({ venueName: "Hall", lat: 28.6, lng: 77.2, items: [{ name: "Rice", traysTotal: 2 }] }) })
    );
    assert.equal(fail.statusCode, 500);
    assert.equal(errSpy.mock.callCount(), 1);
  });

  it("listBatches enforces auth (401), restricts includeHostFields=true to Hosts (403 for Volunteers), and paginates ExclusiveStartKey", async () => {
    assert.equal((await listBatchesHandler({})).statusCode, 401);
    assert.equal((await listBatchesHandler(volEvent("vol-priya", { queryStringParameters: { includeHostFields: "true" } }))).statusCode, 403);

    const b1 = makeStoredBatch({ batchId: "b-1", pickupCode: "1111" });
    const b2 = makeStoredBatch({ batchId: "b-2", pickupCode: "2222" });
    mockQueue.ddb.push({ Items: [b1], LastEvaluatedKey: { batchId: "b-1" } }, { Items: [b2] });

    const pubRes = await listBatchesHandler(volEvent("vol-priya", { queryStringParameters: { limit: "2" } }));
    assert.equal(pubRes.statusCode, 200);
    const pub = JSON.parse(pubRes.body);
    assert.equal(pub.batches.length, 2);
    assert.equal(calls.ddb.length, 2);
    assert.ok(pub.batches.every((b) => !("pickupCode" in b)));

    mockQueue.ddb.push({ Items: [b1] });
    const hostRes = await listBatchesHandler(hostEvent({ queryStringParameters: { includeHostFields: "true" } }));
    assert.equal(JSON.parse(hostRes.body).batches[0].pickupCode, "1111");

    assert.equal((await listBatchesHandler(volEvent("vol-priya", { queryStringParameters: { limit: "0" } }))).statusCode, 400);
    assert.equal((await listBatchesHandler(volEvent("vol-priya", { queryStringParameters: { limit: "abc" } }))).statusCode, 400);
  });

  it("subscribeAlerts enforces auth, validates explicit email, and defaults to JWT email when omitted", async () => {
    assert.equal((await subscribeAlertsHandler({ body: JSON.stringify({ email: "user@example.org" }) })).statusCode, 401);
    assert.equal((await subscribeAlertsHandler(volEvent("vol-priya", { body: JSON.stringify({ email: 123 }) }))).statusCode, 400);
    assert.equal((await subscribeAlertsHandler(volEvent("vol-priya", { body: JSON.stringify({ email: "bad-email" }) }))).statusCode, 400);
    assert.equal((await subscribeAlertsHandler(volEvent("vol-priya", { body: JSON.stringify({ email: `${"a".repeat(250)}@example.test` }) }))).statusCode, 400);

    mockQueue.sns.push({});
    const ok = await subscribeAlertsHandler(volEvent("vol-priya", { body: JSON.stringify({ email: "  User@Example.ORG " }) }));
    assert.equal(ok.statusCode, 200);
    assert.equal(JSON.parse(ok.body).email, "user@example.org");
    assert.equal(calls.sns[0].input.Protocol, "email");
    assert.equal(calls.sns[0].input.Endpoint, "user@example.org");

    mockQueue.sns.push({});
    const defaulted = await subscribeAlertsHandler(volEvent("vol-priya", { body: "{}" }));
    assert.equal(defaulted.statusCode, 200);
    assert.equal(JSON.parse(defaulted.body).email, "vol-priya@example.test");
  });
});

describe("Lambda handlers — claim, checkin, deliver, cancel (JWT role guards & atomic locks)", () => {
  it("claimBatch enforces Volunteers role, overrides spoofed body volunteerId with JWT username, and strips pickupCode", async () => {
    assert.equal((await claimBatchHandler({ pathParameters: { batchId: "b-100" }, body: "{}" })).statusCode, 401);
    assert.equal((await claimBatchHandler(hostEvent({ pathParameters: { batchId: "b-100" }, body: JSON.stringify({ items: [{ itemId: "item_1", qty: 1 }] }) }))).statusCode, 403);

    const afterClaim = makeStoredBatch({
      demoMode: true,
      traysAvailable: 5,
      items: {
        item_1: { itemId: "item_1", name: "Shahi Paneer", traysTotal: 12, traysAvailable: 4 },
        item_2: { itemId: "item_2", name: "Dal Makhani", traysTotal: 4, traysAvailable: 1 },
      },
    });
    mockQueue.ddb.push((cmd) => {
      const claim = cmd.input.ExpressionAttributeValues[":newClaim"];
      afterClaim.claims[claim.claimId] = claim;
      return { Attributes: afterClaim };
    });
    mockQueue.ddb.push((cmd) => {
      const cid = cmd.input.ExpressionAttributeNames["#claimId"];
      afterClaim.claims[cid].claimExpiresAt = cmd.input.ExpressionAttributeValues[":exp"];
      return { Attributes: afterClaim };
    });
    mockQueue.sfn.push({ executionArn: "arn:aws:states:ap-southeast-2:000:execution:NoShow:ns1" });

    const res = await claimBatchHandler(
      volEvent("vol-priya", {
        pathParameters: { batchId: "b-100" },
        body: JSON.stringify({ volunteerId: "vol-spoofed", items: [{ itemId: "item_1", qty: 8 }, { itemId: "item_2", qty: 3 }] }),
      })
    );
    assert.equal(res.statusCode, 200);
    assert.equal(calls.ddb[0].name, "UpdateCommand");
    const body = JSON.parse(res.body);
    assert.equal(body.claim.volunteerId, "vol-priya");
    assert.equal("pickupCode" in body.batch, false);
    assert.equal(body.batch.status, "PARTIALLY_CLAIMED");
    assert.equal(body.claim.traysCount, 11);
    assert.equal(JSON.parse(calls.sfn[0].input.input).waitSeconds, 20);
  });

  it("claimBatch classifies conflicts accurately (404 missing, 409 legacy, 409 expired, 400 unknown item, 409 shortage)", async () => {
    const req = volEvent("vol-1", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ items: [{ itemId: "item_1", qty: 5 }] }) });

    mockQueue.ddb.push(condError(), { Item: null });
    assert.equal((await claimBatchHandler(req)).statusCode, 404);

    mockQueue.ddb.push(condError(), { Item: { batchId: "b-100", status: "OPEN", traysAvailable: 5 } });
    assert.equal((await claimBatchHandler(req)).statusCode, 409);

    mockQueue.ddb.push(condError(), { Item: makeStoredBatch({ expired: true }) });
    assert.equal((await claimBatchHandler(req)).statusCode, 409);

    mockQueue.ddb.push(condError(), { Item: makeStoredBatch() });
    const unk = await claimBatchHandler(volEvent("vol-1", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ items: [{ itemId: "item_99", qty: 1 }] }) }));
    assert.equal(unk.statusCode, 400);

    mockQueue.ddb.push(condError(), { Item: makeStoredBatch({ items: { item_1: { itemId: "item_1", name: "Shahi Paneer", traysTotal: 12, traysAvailable: 2 } }, traysAvailable: 2 }) });
    const shortRes = await claimBatchHandler(req);
    assert.equal(shortRes.statusCode, 409);
    assert.equal(JSON.parse(shortRes.body).details.shortages[0].available, 2);
  });

  it("checkinBatch enforces Volunteers role + 4-digit PIN atomically and returns 403 for wrong volunteer or wrong PIN", async () => {
    assert.equal((await checkinBatchHandler(hostEvent({ pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1", pickupCode: "4829" }) }))).statusCode, 403);

    const withClaim = makeStoredBatch({
      claims: { clm_1: { claimId: "clm_1", volunteerId: "vol-priya", items: { item_1: 4 }, traysCount: 4, status: "CLAIMED", claimedAt: 1000 } },
    });

    assert.equal((await checkinBatchHandler(volEvent("vol-priya", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1", pickupCode: "bad" }) }))).statusCode, 400);

    mockQueue.ddb.push(condError(), { Item: withClaim });
    const wrongVol = await checkinBatchHandler(volEvent("vol-other", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1", pickupCode: "4829" }) }));
    assert.equal(wrongVol.statusCode, 403);

    mockQueue.ddb.push(condError(), { Item: withClaim });
    const wrongPin = await checkinBatchHandler(volEvent("vol-priya", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1", pickupCode: "0000" }) }));
    assert.equal(wrongPin.statusCode, 403);
    assert.match(JSON.parse(wrongPin.body).error, /Invalid venue pickup PIN/);

    const checkedIn = makeStoredBatch({
      claims: { clm_1: { claimId: "clm_1", volunteerId: "vol-priya", items: { item_1: 4 }, traysCount: 4, status: "CHECKED_IN", claimedAt: 1000, claimExpiresAt: null } },
    });
    mockQueue.ddb.push({ Attributes: checkedIn });
    const ok = await checkinBatchHandler(volEvent("vol-priya", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1", pickupCode: "4829" }) }));
    assert.equal(ok.statusCode, 200);
    assert.equal("pickupCode" in JSON.parse(ok.body).batch, false);
    assert.equal(JSON.parse(ok.body).claim.status, "CHECKED_IN");
  });

  it("deliverBatch allows post-expiry delivery of CHECKED_IN claims and enforces Volunteers role + ownership", async () => {
    assert.equal((await deliverBatchHandler(hostEvent({ pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1" }) }))).statusCode, 403);

    const expiredCheckedIn = makeStoredBatch({
      expired: true,
      traysAvailable: 0,
      claims: { clm_1: { claimId: "clm_1", volunteerId: "vol-priya", items: { item_1: 12 }, traysCount: 12, status: "CHECKED_IN", claimedAt: 1000 } },
    });
    mockQueue.ddb.push(condError(), { Item: expiredCheckedIn });
    assert.equal((await deliverBatchHandler(volEvent("vol-other", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1" }) }))).statusCode, 403);

    const delivered = makeStoredBatch({
      expired: true,
      traysAvailable: 0,
      claims: { clm_1: { claimId: "clm_1", volunteerId: "vol-priya", items: { item_1: 12 }, traysCount: 12, status: "DELIVERED", claimedAt: 1000 } },
    });
    mockQueue.ddb.push({ Attributes: delivered });
    const ok = await deliverBatchHandler(volEvent("vol-priya", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1" }) }));
    assert.equal(ok.statusCode, 200);
    assert.equal(JSON.parse(ok.body).batch.status, "PARTIALLY_DELIVERED");
    assert.equal("pickupCode" in JSON.parse(ok.body).batch, false);
  });

  it("cancelClaim enforces Volunteers role + ownership, refunds trays once, and sends itemized SNS re-alert", async () => {
    assert.equal((await cancelClaimHandler(hostEvent({ pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1" }) }))).statusCode, 403);

    const claimedBatch = makeStoredBatch({
      traysAvailable: 5,
      claims: { clm_1: { claimId: "clm_1", volunteerId: "vol-priya", items: { item_1: 8, item_2: 3 }, traysCount: 11, status: "CLAIMED", claimedAt: 1000 } },
    });

    mockQueue.ddb.push({ Item: claimedBatch });
    assert.equal((await cancelClaimHandler(volEvent("vol-other", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1" }) }))).statusCode, 403);

    const refundedBatch = makeStoredBatch({
      traysAvailable: 16,
      claims: { clm_1: { claimId: "clm_1", volunteerId: "vol-priya", items: { item_1: 8, item_2: 3 }, traysCount: 11, status: "CANCELLED", claimedAt: 1000 } },
    });
    mockQueue.ddb.push({ Item: claimedBatch }, { Attributes: refundedBatch });
    mockQueue.sns.push({ MessageId: "m-cancel" });

    const ok = await cancelClaimHandler(volEvent("vol-priya", { pathParameters: { batchId: "b-100" }, body: JSON.stringify({ claimId: "clm_1" }) }));
    assert.equal(ok.statusCode, 200);
    assert.equal("pickupCode" in JSON.parse(ok.body).batch, false);
    assert.match(calls.sns[0].input.Message, /Shahi Paneer: 8 trays/);
    assert.match(calls.sns[0].input.Message, /Navigate: https:\/\/www\.google\.com\/maps\/dir/);
  });
});

describe("Step Functions task Lambdas — releaseIfNoShow & expireBatch", () => {
  it("releaseIfNoShow no-ops cleanly on invalid payloads and ConditionalCheckFailedException, and refunds + alerts on timeout", async (t) => {
    const warnSpy = t.mock.method(console, "warn", () => {});
    const invalid = await releaseNoShowHandler({ batchId: "b-1" });
    assert.equal(invalid.released, false);
    assert.equal(invalid.reason, "invalid_or_legacy_input");

    const badItems = await releaseNoShowHandler({
      batchId: "b-1", claimId: "clm_1", volunteerId: "vol-1", claimedAt: 1000, traysCount: 2, claimedItems: [{ itemId: "", qty: 2 }],
    });
    assert.equal(badItems.released, false);
    assert.equal(badItems.reason, "invalid_items_input");
    assert.equal(warnSpy.mock.callCount(), 2);

    const validEvt = {
      batchId: "b-100", claimId: "clm_1", volunteerId: "vol-1", claimedAt: 1000, traysCount: 4, claimedItems: [{ itemId: "item_1", qty: 4 }],
    };
    mockQueue.ddb.push(condError());
    const noop = await releaseNoShowHandler(validEvt);
    assert.equal(noop.released, false);

    mockQueue.ddb.push({ Attributes: makeStoredBatch() });
    mockQueue.sns.push({});
    const released = await releaseNoShowHandler(validEvt);
    assert.equal(released.released, true);
    assert.match(calls.sns[0].input.Subject, /4 trays available again/);
  });

  it("expireBatch protects CHECKED_IN/DELIVERED claims, retries once on concurrent state change, and handles legacy rows", async (t) => {
    const warnSpy = t.mock.method(console, "warn", () => {});
    assert.equal((await expireBatchHandler({})).reason, "invalid_input");
    assert.equal(warnSpy.mock.callCount(), 1);

    mockQueue.ddb.push({ Item: makeStoredBatch({ traysAvailable: 0, claims: { c1: { claimId: "c1", status: "CHECKED_IN" } } }) });
    assert.equal((await expireBatchHandler({ batchId: "b-100" })).reason, "all_trays_checked_in_or_delivered");

    const withUncheckedClaim = makeStoredBatch({
      traysAvailable: 4,
      claims: {
        c1: { claimId: "c1", status: "CHECKED_IN" },
        c2: { claimId: "c2", status: "CLAIMED" },
      },
    });
    mockQueue.ddb.push({ Item: withUncheckedClaim }, condError(), { Item: withUncheckedClaim }, { Attributes: { ...withUncheckedClaim, expired: true } });
    const retried = await expireBatchHandler({ batchId: "b-100" });
    assert.equal(retried.expired, true);
    assert.equal(retried.expiredClaims, 1);

    mockQueue.ddb.push({ Item: { batchId: "leg-1", status: "OPEN", traysAvailable: 5 } }, { Attributes: { batchId: "leg-1", status: "EXPIRED" } });
    const leg = await expireBatchHandler({ batchId: "leg-1" });
    assert.equal(leg.expired, true);
  });
});
