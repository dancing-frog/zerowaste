import crypto from "node:crypto";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { StartExecutionCommand } from "@aws-sdk/client-sfn";
import { getDdb, getSfn } from "../lib/clients.mjs";
import { json, errorResponse } from "../lib/response.mjs";
import { parseVolunteerAction, validateClaimItems } from "../lib/request.mjs";
import {
  formatBatch,
  getBatchConsistent,
  historyEntry,
} from "../lib/batches.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, data, error: inputError } =
    parseVolunteerAction(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  const {
    items: normalizedItems,
    totalQty,
    error: itemsError,
  } = validateClaimItems(data.items);
  if (itemsError) {
    return errorResponse(400, itemsError);
  }

  const now = Date.now();
  const claimId = `clm_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const claimedItemsMap = {};
  for (const req of normalizedItems) {
    claimedItemsMap[req.itemId] = req.qty;
  }

  const newClaim = {
    claimId,
    volunteerId,
    items: claimedItemsMap,
    traysCount: totalQty,
    status: "CLAIMED",
    claimedAt: now,
    claimExpiresAt: null,
    checkedInAt: null,
    deliveredAt: null,
    cancelledAt: null,
    releasedAt: null,
  };

  const exprNames = {
    "#items": "items",
    "#claims": "claims",
    "#claimId": claimId,
    "#expired": "expired",
    "#h": "history",
  };

  const itemSummary = normalizedItems
    .map((req) => `${req.qty}x ${req.itemId}`)
    .join(", ");

  const exprValues = {
    ":true": true,
    ":now": now,
    ":totalReqQty": totalQty,
    ":newClaim": newClaim,
    ":emptyList": [],
    ":historyEntry": [
      historyEntry(
        "CLAIMED",
        now,
        volunteerId,
        `${volunteerId} claimed ${totalQty} trays (${itemSummary}) [${claimId}]`
      ),
    ],
  };

  const conditionParts = [
    "attribute_exists(batchId)",
    "#expired <> :true",
    "expiresAt > :now",
    "traysAvailable >= :totalReqQty",
    "attribute_not_exists(#claims.#claimId)",
  ];

  const setParts = [
    "traysAvailable = traysAvailable - :totalReqQty",
    "#claims.#claimId = :newClaim",
    "#h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
  ];

  normalizedItems.forEach((req, idx) => {
    const nameKey = `#i${idx}`;
    const qtyKey = `:q${idx}`;
    exprNames[nameKey] = req.itemId;
    exprValues[qtyKey] = req.qty;
    conditionParts.push(
      `attribute_exists(#items.${nameKey})`,
      `#items.${nameKey}.traysAvailable >= ${qtyKey}`
    );
    setParts.push(
      `#items.${nameKey}.traysAvailable = #items.${nameKey}.traysAvailable - ${qtyKey}`
    );
  });

  const ddb = getDdb();

  try {
    const result = await ddb.send(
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

    let updatedBatch = result.Attributes;
    const waitSeconds = Boolean(updatedBatch.demoMode) ? 20 : 900;
    const claimExpiresAt = now + waitSeconds * 1000;

    try {
      const claimExpiryResult = await ddb.send(
        new UpdateCommand({
          TableName: process.env.TABLE_NAME,
          Key: { batchId },
          UpdateExpression: "SET #claims.#claimId.claimExpiresAt = :claimExpiresAt",
          ConditionExpression:
            "attribute_exists(#claims.#claimId) AND #claims.#claimId.#s = :claimed",
          ExpressionAttributeNames: {
            "#claims": "claims",
            "#claimId": claimId,
            "#s": "status",
          },
          ExpressionAttributeValues: {
            ":claimExpiresAt": claimExpiresAt,
            ":claimed": "CLAIMED",
          },
          ReturnValues: "ALL_NEW",
        })
      );
      updatedBatch = claimExpiryResult.Attributes;
    } catch (claimExpiryErr) {
      if (claimExpiryErr?.name !== "ConditionalCheckFailedException") {
        console.error(
          `Failed to set claimExpiresAt for claim ${claimId} on batch ${batchId}:`,
          claimExpiryErr
        );
      }
    }

    let noShowExecutionArn = null;
    if (process.env.NOSHOW_STATE_MACHINE_ARN) {
      try {
        const exec = await getSfn().send(
          new StartExecutionCommand({
            stateMachineArn: process.env.NOSHOW_STATE_MACHINE_ARN,
            input: JSON.stringify({
              batchId,
              claimId,
              volunteerId,
              claimedAt: now,
              claimedItems: normalizedItems,
              traysCount: totalQty,
              waitSeconds,
            }),
          })
        );
        noShowExecutionArn = exec.executionArn ?? null;
      } catch (sfnErr) {
        console.error(
          `Failed to start no-show state machine for claim ${claimId} on batch ${batchId}:`,
          sfnErr
        );
      }
    } else {
      console.error("NOSHOW_STATE_MACHINE_ARN is not configured");
    }

    const formattedBatch = formatBatch(updatedBatch, {
      includeHostFields: false,
    });
    const claim =
      formattedBatch.claimsList.find((c) => c.claimId === claimId) ||
      updatedBatch.claims?.[claimId];

    return json(200, {
      batch: formattedBatch,
      claim,
      noShowExecutionArn,
    });
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to claim batch ${batchId}:`, err);
      return errorResponse(500, "Failed to claim batch");
    }

    try {
      const item = await getBatchConsistent(batchId);
      if (!item) {
        return errorResponse(404, "Batch not found");
      }

      if (!item.items || typeof item.items !== "object" || Array.isArray(item.items)) {
        return json(409, {
          error: "Legacy batch does not support multi-item partial claims",
          currentStatus: item.status,
        });
      }

      if (item.expired === true || item.expiresAt <= now) {
        return json(409, {
          error: "Batch has expired",
          currentStatus: "EXPIRED",
          expiresAt: item.expiresAt,
        });
      }

      const unknownIds = normalizedItems
        .map((req) => req.itemId)
        .filter((id) => !item.items[id]);
      if (unknownIds.length > 0) {
        return errorResponse(400, `Unknown itemId: ${unknownIds.join(", ")}`);
      }

      const shortages = normalizedItems
        .filter((req) => Number(item.items[req.itemId]?.traysAvailable ?? 0) < req.qty)
        .map((req) => ({
          itemId: req.itemId,
          name: item.items[req.itemId].name,
          requested: req.qty,
          available: Number(item.items[req.itemId].traysAvailable ?? 0),
        }));

      if (shortages.length > 0) {
        const summary = shortages
          .map(
            (s) => `${s.name} (requested ${s.requested}, available ${s.available})`
          )
          .join("; ");
        return json(409, {
          error: `Insufficient trays for ${summary}`,
          details: { shortages },
        });
      }

      return json(409, {
        error: "Batch trays are no longer available for this claim",
      });
    } catch (lookupErr) {
      console.error(
        `Failed to inspect batch ${batchId} after claim conflict:`,
        lookupErr
      );
      return errorResponse(500, "Failed to verify batch state");
    }
  }
};
