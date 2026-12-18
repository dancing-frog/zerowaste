import crypto from "node:crypto";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb, inspectBatchOnConflict, startWorkflow } from "../lib/aws.mjs";
import {
  BATCH_STATUS,
  CLAIM_ID_HEX_LEN,
  CLAIM_STATUS,
  createHistoryEntry,
  DEMO_NOSHOW_SECONDS,
  errorResponse,
  formatVolunteerClaimPayload,
  HISTORY_EVENT,
  isBatchExpired,
  isMultiItemBatch,
  json,
  MS_PER_SECOND,
  parseVolunteerAction,
  STANDARD_NOSHOW_SECONDS,
  validateClaimItems,
} from "../lib/domain.mjs";

function buildClaimCommand({ batchId, claimId, volunteerId, items, totalQty, now }) {
  const names = { "#items": "items", "#claims": "claims", "#claimId": claimId, "#expired": "expired", "#h": "history" };
  const summary = items.map((r) => `${r.qty}x ${r.itemId}`).join(", ");
  const values = {
    ":true": true,
    ":now": now,
    ":totalQty": totalQty,
    ":emptyList": [],
    ":newClaim": {
      claimId,
      volunteerId,
      items: Object.fromEntries(items.map((r) => [r.itemId, r.qty])),
      traysCount: totalQty,
      status: CLAIM_STATUS.CLAIMED,
      claimedAt: now,
      claimExpiresAt: null,
      checkedInAt: null,
      deliveredAt: null,
      cancelledAt: null,
      releasedAt: null,
    },
    ":historyEntry": [createHistoryEntry({ event: HISTORY_EVENT.CLAIMED, at: now, actor: volunteerId, note: `${volunteerId} claimed ${totalQty} trays (${summary}) [${claimId}]` })],
  };
  const conds = ["attribute_exists(batchId)", "#expired <> :true", "expiresAt > :now", "traysAvailable >= :totalQty", "attribute_not_exists(#claims.#claimId)"];
  const sets = ["traysAvailable = traysAvailable - :totalQty", "#claims.#claimId = :newClaim", "#h = list_append(if_not_exists(#h, :emptyList), :historyEntry)"];

  items.forEach((req, i) => {
    names[`#i${i}`] = req.itemId;
    values[`:q${i}`] = req.qty;
    conds.push(`attribute_exists(#items.#i${i})`, `#items.#i${i}.traysAvailable >= :q${i}`);
    sets.push(`#items.#i${i}.traysAvailable = #items.#i${i}.traysAvailable - :q${i}`);
  });

  return new UpdateCommand({
    TableName: process.env.TABLE_NAME,
    Key: { batchId },
    UpdateExpression: `SET ${sets.join(", ")}`,
    ConditionExpression: conds.join(" AND "),
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
    ReturnValues: "ALL_NEW",
  });
}

export const handler = async (event) => {
  const { batchId, volunteerId, data, error } = parseVolunteerAction(event);
  if (error) return errorResponse(400, error);
  const { items, totalQty, error: itemsError } = validateClaimItems(data.items);
  if (itemsError) return errorResponse(400, itemsError);

  const now = Date.now();
  const claimId = `clm_${crypto.randomUUID().replace(/-/g, "").slice(0, CLAIM_ID_HEX_LEN)}`;

  try {
    let updated = (await getDdb().send(buildClaimCommand({ batchId, claimId, volunteerId, items, totalQty, now }))).Attributes;
    const waitSeconds = updated.demoMode ? DEMO_NOSHOW_SECONDS : STANDARD_NOSHOW_SECONDS;

    try {
      updated = (
        await getDdb().send(
          new UpdateCommand({
            TableName: process.env.TABLE_NAME,
            Key: { batchId },
            UpdateExpression: "SET #claims.#claimId.claimExpiresAt = :exp",
            ConditionExpression: "attribute_exists(#claims.#claimId) AND #claims.#claimId.#s = :claimed",
            ExpressionAttributeNames: { "#claims": "claims", "#claimId": claimId, "#s": "status" },
            ExpressionAttributeValues: { ":exp": now + waitSeconds * MS_PER_SECOND, ":claimed": CLAIM_STATUS.CLAIMED },
            ReturnValues: "ALL_NEW",
          })
        )
      ).Attributes;
    } catch (expErr) {
      if (expErr?.name !== "ConditionalCheckFailedException") console.error(`Failed to set claimExpiresAt for ${claimId}:`, expErr);
    }

    const noShowExecutionArn = await startWorkflow(
      process.env.NOSHOW_STATE_MACHINE_ARN,
      { batchId, claimId, volunteerId, claimedAt: now, claimedItems: items, traysCount: totalQty, waitSeconds },
      `noshow:${claimId}`
    );

    return json(200, { ...formatVolunteerClaimPayload(updated, claimId), noShowExecutionArn });
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to claim batch ${batchId}:`, err);
      return errorResponse(500, "Failed to claim batch");
    }
    return inspectBatchOnConflict(batchId, "claim", (item) => {
      if (!isMultiItemBatch(item)) return json(409, { error: "Legacy batch does not support multi-item partial claims", currentStatus: item.status });
      if (isBatchExpired(item, now)) return json(409, { error: "Batch has expired", currentStatus: BATCH_STATUS.EXPIRED, expiresAt: item.expiresAt });
      const unknown = items.map((r) => r.itemId).filter((id) => !item.items[id]);
      if (unknown.length) return errorResponse(400, `Unknown itemId: ${unknown.join(", ")}`);
      const shortages = items
        .filter((r) => Number(item.items[r.itemId]?.traysAvailable ?? 0) < r.qty)
        .map((r) => ({ itemId: r.itemId, name: item.items[r.itemId].name, requested: r.qty, available: Number(item.items[r.itemId].traysAvailable ?? 0) }));
      if (shortages.length) {
        const msg = shortages.map((s) => `${s.name} (requested ${s.requested}, available ${s.available})`).join("; ");
        return json(409, { error: `Insufficient trays for ${msg}`, details: { shortages } });
      }
      return json(409, { error: "Batch trays are no longer available for this claim" });
    });
  }
};
