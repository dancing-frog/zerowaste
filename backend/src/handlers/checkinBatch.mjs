import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb, inspectBatchOnConflict } from "../lib/aws.mjs";
import {
  BATCH_STATUS,
  CLAIM_STATUS,
  createHistoryEntry,
  errorResponse,
  formatVolunteerClaimPayload,
  HISTORY_EVENT,
  isBatchExpired,
  json,
  parseClaimAction,
  parsePickupCode,
} from "../lib/domain.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, claimId, data, error } = parseClaimAction(event);
  if (error) return errorResponse(400, error);
  const { pickupCode, error: pinError } = parsePickupCode(data.pickupCode);
  if (pinError) return errorResponse(400, pinError);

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
        ExpressionAttributeNames: { "#claims": "claims", "#claimId": claimId, "#s": "status", "#expired": "expired", "#h": "history" },
        ExpressionAttributeValues: {
          ":true": true,
          ":now": now,
          ":pickupCode": pickupCode,
          ":claimed": CLAIM_STATUS.CLAIMED,
          ":checkedIn": CLAIM_STATUS.CHECKED_IN,
          ":volunteerId": volunteerId,
          ":nullVal": null,
          ":emptyList": [],
          ":historyEntry": [createHistoryEntry({ event: HISTORY_EVENT.CHECKED_IN, at: now, actor: volunteerId, note: `${volunteerId} checked in with venue pickup PIN [${claimId}]` })],
        },
        ReturnValues: "ALL_NEW",
      })
    );
    return json(200, formatVolunteerClaimPayload(result.Attributes, claimId));
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to check in claim ${claimId} on batch ${batchId}:`, err);
      return errorResponse(500, "Failed to check in claim");
    }
    return inspectBatchOnConflict(batchId, "check-in", (item) => {
      if (!item.claims || typeof item.claims !== "object") return json(409, { error: "Legacy batch does not support per-claim check-in" });
      const claim = item.claims[claimId];
      if (!claim) return errorResponse(404, "Claim not found");
      if (claim.status === CLAIM_STATUS.CLAIMED && claim.volunteerId !== volunteerId) {
        return json(403, { error: "Claim belongs to a different volunteer", currentStatus: claim.status, claimedBy: claim.volunteerId });
      }
      if (claim.status === CLAIM_STATUS.CLAIMED && claim.volunteerId === volunteerId && item.pickupCode !== pickupCode) {
        return json(403, { error: "Invalid venue pickup PIN", currentStatus: claim.status });
      }
      if (isBatchExpired(item, now)) return json(409, { error: "Batch has expired", currentStatus: BATCH_STATUS.EXPIRED, expiresAt: item.expiresAt });
      return json(409, { error: `Claim cannot be checked in from status ${claim.status}`, currentStatus: claim.status });
    });
  }
};
