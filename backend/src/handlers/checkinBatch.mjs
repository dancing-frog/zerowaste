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

  if (typeof data.pickupCode !== "string") {
    return errorResponse(
      400,
      "pickupCode is required and must be a 4-digit string"
    );
  }

  const pickupCode = data.pickupCode.trim();
  if (!/^\d{4}$/.test(pickupCode)) {
    return errorResponse(400, "pickupCode must be a 4-digit numeric PIN");
  }

  const now = Date.now();

  try {
    const result = await getDdb().send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #claims.#claimId.#s = :checkedIn, #claims.#claimId.checkedInAt = :now, #claims.#claimId.claimExpiresAt = :nullVal, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND #expired <> :true AND expiresAt > :now AND pickupCode = :pickupCode AND attribute_exists(#claims.#claimId) AND #claims.#claimId.#s = :claimed AND #claims.#claimId.volunteerId = :volunteerId",
        ExpressionAttributeNames: {
          "#claims": "claims",
          "#claimId": claimId,
          "#s": "status",
          "#expired": "expired",
          "#h": "history",
        },
        ExpressionAttributeValues: {
          ":true": true,
          ":now": now,
          ":pickupCode": pickupCode,
          ":claimed": "CLAIMED",
          ":checkedIn": "CHECKED_IN",
          ":volunteerId": volunteerId,
          ":nullVal": null,
          ":emptyList": [],
          ":historyEntry": [
            historyEntry(
              "CHECKED_IN",
              now,
              volunteerId,
              `${volunteerId} checked in with venue pickup PIN [${claimId}]`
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
        `Failed to check in claim ${claimId} on batch ${batchId}:`,
        err
      );
      return errorResponse(500, "Failed to check in claim");
    }

    try {
      const item = await getBatchConsistent(batchId);
      if (!item) {
        return errorResponse(404, "Batch not found");
      }

      if (!item.claims || typeof item.claims !== "object") {
        return json(409, {
          error: "Legacy batch does not support per-claim check-in",
        });
      }

      const claim = item.claims[claimId];
      if (!claim) {
        return errorResponse(404, "Claim not found");
      }

      if (claim.status === "CLAIMED" && claim.volunteerId !== volunteerId) {
        return json(403, {
          error: "Claim belongs to a different volunteer",
          currentStatus: claim.status,
          claimedBy: claim.volunteerId,
        });
      }

      if (
        claim.status === "CLAIMED" &&
        claim.volunteerId === volunteerId &&
        item.pickupCode !== pickupCode
      ) {
        return json(403, {
          error: "Invalid venue pickup PIN",
          currentStatus: claim.status,
        });
      }

      if (item.expired === true || item.expiresAt <= now) {
        return json(409, {
          error: "Batch has expired",
          currentStatus: "EXPIRED",
          expiresAt: item.expiresAt,
        });
      }

      return json(409, {
        error: `Claim cannot be checked in from status ${claim.status}`,
        currentStatus: claim.status,
      });
    } catch (lookupErr) {
      console.error(
        `Failed to inspect batch ${batchId} after check-in conflict:`,
        lookupErr
      );
      return errorResponse(500, "Failed to verify batch state");
    }
  }
};
