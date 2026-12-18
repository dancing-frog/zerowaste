import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb, inspectBatchOnConflict } from "../lib/aws.mjs";
import {
  CLAIM_STATUS,
  createHistoryEntry,
  errorResponse,
  formatVolunteerClaimPayload,
  HISTORY_EVENT,
  json,
  parseClaimAction,
} from "../lib/domain.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, claimId, error } = parseClaimAction(event);
  if (error) return errorResponse(400, error);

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
        ExpressionAttributeNames: { "#claims": "claims", "#claimId": claimId, "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":checkedIn": CLAIM_STATUS.CHECKED_IN,
          ":delivered": CLAIM_STATUS.DELIVERED,
          ":volunteerId": volunteerId,
          ":now": now,
          ":emptyList": [],
          ":historyEntry": [createHistoryEntry({ event: HISTORY_EVENT.DELIVERED, at: now, actor: volunteerId, note: `${volunteerId} completed delivery [${claimId}]` })],
        },
        ReturnValues: "ALL_NEW",
      })
    );
    return json(200, formatVolunteerClaimPayload(result.Attributes, claimId));
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to deliver claim ${claimId} on batch ${batchId}:`, err);
      return errorResponse(500, "Failed to deliver claim");
    }
    return inspectBatchOnConflict(batchId, "delivery", (item) => {
      if (!item.claims || typeof item.claims !== "object") return json(409, { error: "Legacy batch does not support per-claim delivery" });
      const claim = item.claims[claimId];
      if (!claim) return errorResponse(404, "Claim not found");
      if (claim.status === CLAIM_STATUS.CHECKED_IN && claim.volunteerId !== volunteerId) {
        return json(403, { error: "Only the claiming volunteer can deliver this claim", currentStatus: claim.status, claimedBy: claim.volunteerId });
      }
      return json(409, { error: `Claim cannot be delivered from status ${claim.status}`, currentStatus: claim.status });
    });
  }
};
