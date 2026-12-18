import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { getBatchConsistent, historyEntry } from "../lib/batches.mjs";

async function expireLegacyBatch(batchId, now) {
  try {
    await getDdb().send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #s = :expired, traysAvailable = :zero, claimExpiresAt = :nullVal, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND (#s = :open OR #s = :claimed)",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":expired": "EXPIRED",
          ":open": "OPEN",
          ":claimed": "CLAIMED",
          ":zero": 0,
          ":nullVal": null,
          ":emptyList": [],
          ":historyEntry": [
            historyEntry(
              "EXPIRED",
              now,
              "system",
              "Expired after food safety window elapsed"
            ),
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );
    return { expired: true, batchId };
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") {
      return {
        expired: false,
        batchId,
        reason: "already_checked_in_delivered_or_expired",
      };
    }
    throw err;
  }
}

export const handler = async (event) => {
  const { batchId } = event || {};

  if (!batchId) {
    console.warn("Invalid expireBatch event payload:", event);
    return {
      expired: false,
      batchId: null,
      reason: "invalid_input",
    };
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const batch = await getBatchConsistent(batchId);
    if (!batch) {
      return { expired: false, batchId, reason: "not_found" };
    }

    const now = Date.now();
    if (!batch.items || typeof batch.items !== "object" || Array.isArray(batch.items)) {
      return expireLegacyBatch(batchId, now);
    }

    if (batch.expired === true) {
      return { expired: false, batchId, reason: "already_expired" };
    }

    const claimedClaims = Object.values(batch.claims || {}).filter(
      (c) => c && c.status === "CLAIMED"
    );
    const traysAvailable = Number(batch.traysAvailable ?? 0);

    if (traysAvailable === 0 && claimedClaims.length === 0) {
      return {
        expired: false,
        batchId,
        reason: "all_trays_checked_in_or_delivered",
      };
    }

    const itemIds = Object.keys(batch.items);
    const exprNames = {
      "#expired": "expired",
      "#h": "history",
    };
    const exprValues = {
      ":true": true,
      ":zero": 0,
      ":emptyList": [],
      ":historyEntry": [
        historyEntry(
          "EXPIRED",
          now,
          "system",
          claimedClaims.length > 0
            ? `Food safety window closed; expired ${traysAvailable} unclaimed trays and ${claimedClaims.length} unchecked-in claim(s)`
            : `Food safety window closed; expired ${traysAvailable} unclaimed trays`
        ),
      ],
    };

    const setParts = [
      "#expired = :true",
      "traysAvailable = :zero",
      "#h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
    ];
    const conditionParts = [
      "attribute_exists(batchId)",
      "#expired <> :true",
    ];

    if (itemIds.length > 0) {
      exprNames["#items"] = "items";
      itemIds.forEach((itemId, idx) => {
        const key = `#i${idx}`;
        exprNames[key] = itemId;
        setParts.push(`#items.${key}.traysAvailable = :zero`);
      });
    }

    if (claimedClaims.length > 0) {
      exprNames["#claims"] = "claims";
      exprNames["#s"] = "status";
      exprValues[":claimed"] = "CLAIMED";
      exprValues[":expiredStatus"] = "EXPIRED";
      exprValues[":nullVal"] = null;

      claimedClaims.forEach((claim, idx) => {
        const key = `#c${idx}`;
        exprNames[key] = claim.claimId;
        conditionParts.push(`#claims.${key}.#s = :claimed`);
        setParts.push(
          `#claims.${key}.#s = :expiredStatus`,
          `#claims.${key}.claimExpiresAt = :nullVal`
        );
      });
    }

    try {
      await getDdb().send(
        new UpdateCommand({
          TableName: process.env.TABLE_NAME,
          Key: { batchId },
          UpdateExpression: `SET ${setParts.join(", ")}`,
          ConditionExpression: conditionParts.join(" AND "),
          ExpressionAttributeNames: exprNames,
          ExpressionAttributeValues: exprValues,
          ReturnValues: "ALL_NEW",
        })
      );

      return {
        expired: true,
        batchId,
        expiredClaims: claimedClaims.length,
      };
    } catch (err) {
      if (err?.name === "ConditionalCheckFailedException") {
        if (attempt === 0) {
          continue;
        }
        return {
          expired: false,
          batchId,
          reason: "concurrent_state_change",
        };
      }

      console.error(`Failed to expire batch ${batchId}:`, err);
      throw err;
    }
  }

  return { expired: false, batchId, reason: "retry_exhausted" };
};
