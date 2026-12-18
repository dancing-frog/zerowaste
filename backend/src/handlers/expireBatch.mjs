import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getBatchConsistent, getDdb } from "../lib/aws.mjs";
import {
  BATCH_STATUS,
  CLAIM_STATUS,
  createHistoryEntry,
  EXPIRE_MAX_ATTEMPTS,
  HISTORY_EVENT,
  isMultiItemBatch,
} from "../lib/domain.mjs";

async function expireLegacyBatch(batchId, now) {
  try {
    await getDdb().send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression: "SET #s = :expired, traysAvailable = :zero, claimExpiresAt = :nullVal, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression: "attribute_exists(batchId) AND (#s = :open OR #s = :claimed)",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":expired": BATCH_STATUS.EXPIRED,
          ":open": BATCH_STATUS.OPEN,
          ":claimed": BATCH_STATUS.CLAIMED,
          ":zero": 0,
          ":nullVal": null,
          ":emptyList": [],
          ":historyEntry": [createHistoryEntry({ event: HISTORY_EVENT.EXPIRED, at: now, actor: "system", note: "Expired after food safety window elapsed" })],
        },
        ReturnValues: "ALL_NEW",
      })
    );
    return { expired: true, batchId };
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") return { expired: false, batchId, reason: "already_checked_in_delivered_or_expired" };
    throw err;
  }
}

export const handler = async (event) => {
  const { batchId } = event || {};
  if (!batchId) {
    console.warn("Invalid expireBatch event payload:", event);
    return { expired: false, batchId: null, reason: "invalid_input" };
  }

  for (let attempt = 0; attempt < EXPIRE_MAX_ATTEMPTS; attempt++) {
    const batch = await getBatchConsistent(batchId);
    if (!batch) return { expired: false, batchId, reason: "not_found" };

    const now = Date.now();
    if (!isMultiItemBatch(batch)) return expireLegacyBatch(batchId, now);
    if (batch.expired === true) return { expired: false, batchId, reason: "already_expired" };

    const claimed = Object.values(batch.claims || {}).filter((c) => c?.status === CLAIM_STATUS.CLAIMED);
    const avail = Number(batch.traysAvailable ?? 0);
    if (avail === 0 && claimed.length === 0) return { expired: false, batchId, reason: "all_trays_checked_in_or_delivered" };

    const names = { "#expired": "expired", "#h": "history" };
    const values = {
      ":true": true,
      ":zero": 0,
      ":emptyList": [],
      ":historyEntry": [
        createHistoryEntry({
          event: HISTORY_EVENT.EXPIRED,
          at: now,
          actor: "system",
          note: claimed.length
            ? `Food safety window closed; expired ${avail} unclaimed trays and ${claimed.length} unchecked-in claim(s)`
            : `Food safety window closed; expired ${avail} unclaimed trays`,
        }),
      ],
    };
    const sets = ["#expired = :true", "traysAvailable = :zero", "#h = list_append(if_not_exists(#h, :emptyList), :historyEntry)"];
    const conds = ["attribute_exists(batchId)", "#expired <> :true"];

    const itemIds = Object.keys(batch.items);
    if (itemIds.length) {
      names["#items"] = "items";
      itemIds.forEach((id, i) => {
        names[`#i${i}`] = id;
        sets.push(`#items.#i${i}.traysAvailable = :zero`);
      });
    }
    if (claimed.length) {
      names["#claims"] = "claims";
      names["#s"] = "status";
      values[":claimed"] = CLAIM_STATUS.CLAIMED;
      values[":expiredStatus"] = CLAIM_STATUS.EXPIRED;
      values[":nullVal"] = null;
      claimed.forEach((c, i) => {
        names[`#c${i}`] = c.claimId;
        conds.push(`#claims.#c${i}.#s = :claimed`);
        sets.push(`#claims.#c${i}.#s = :expiredStatus`, `#claims.#c${i}.claimExpiresAt = :nullVal`);
      });
    }

    try {
      await getDdb().send(
        new UpdateCommand({
          TableName: process.env.TABLE_NAME,
          Key: { batchId },
          UpdateExpression: `SET ${sets.join(", ")}`,
          ConditionExpression: conds.join(" AND "),
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ReturnValues: "ALL_NEW",
        })
      );
      return { expired: true, batchId, expiredClaims: claimed.length };
    } catch (err) {
      if (err?.name === "ConditionalCheckFailedException") {
        if (attempt < EXPIRE_MAX_ATTEMPTS - 1) continue;
        return { expired: false, batchId, reason: "concurrent_state_change" };
      }
      console.error(`Failed to expire batch ${batchId}:`, err);
      throw err;
    }
  }
  return { expired: false, batchId, reason: "retry_exhausted" };
};
