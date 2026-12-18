import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { json, errorResponse } from "../lib/response.mjs";
import { parseClaimId, parseVolunteerAction } from "../lib/request.mjs";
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

  const { claimId, error: claimIdError } = parseClaimId(data);
  if (claimIdError) {
    return errorResponse(400, claimIdError);
  }

  const now = Date.now();

  try {
    const result = await getDdb().send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #claims.#claimId.#s = :delivered, #claims.#claimId.deliveredAt = :now, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND attribute_exists(#claims.#claimId) AND #claims.#claimId.#s = :checkedIn AND #claims.#claimId.volunteerId = :volunteerId",
        ExpressionAttributeNames: {
          "#claims": "claims",
          "#claimId": claimId,
          "#s": "status",
          "#h": "history",
        },
        ExpressionAttributeValues: {
          ":checkedIn": "CHECKED_IN",
          ":delivered": "DELIVERED",
          ":volunteerId": volunteerId,
          ":now": now,
          ":emptyList": [],
          ":historyEntry": [
            historyEntry(
              "DELIVERED",
              now,
              volunteerId,
              `${volunteerId} completed delivery [${claimId}]`
            ),
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );

    const formattedBatch = formatBatch(result.Attributes, {
      includeHostFields: false,
    });
    const updatedClaim =
      formattedBatch.claimsList.find((c) => c.claimId === claimId) ||
      result.Attributes.claims?.[claimId];

    return json(200, { batch: formattedBatch, claim: updatedClaim });
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(
        `Failed to deliver claim ${claimId} on batch ${batchId}:`,
        err
      );
      return errorResponse(500, "Failed to deliver claim");
    }

    try {
      const item = await getBatchConsistent(batchId);
      if (!item) {
        return errorResponse(404, "Batch not found");
      }

      if (!item.claims || typeof item.claims !== "object") {
        return json(409, {
          error: "Legacy batch does not support per-claim delivery",
        });
      }

      const claim = item.claims[claimId];
      if (!claim) {
        return errorResponse(404, "Claim not found");
      }

      if (claim.status === "CHECKED_IN" && claim.volunteerId !== volunteerId) {
        return json(403, {
          error: "Only the claiming volunteer can deliver this claim",
          currentStatus: claim.status,
          claimedBy: claim.volunteerId,
        });
      }

      return json(409, {
        error: `Claim cannot be delivered from status ${claim.status}`,
        currentStatus: claim.status,
      });
    } catch (lookupErr) {
      console.error(
        `Failed to inspect batch ${batchId} after delivery conflict:`,
        lookupErr
      );
      return errorResponse(500, "Failed to verify batch state");
    }
  }
};
