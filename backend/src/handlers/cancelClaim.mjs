import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getBatchConsistent, getDdb, publishBatchAlert } from "../lib/aws.mjs";
import {
  BATCH_STATUS,
  buildClaimRefundUpdateParams,
  CLAIM_STATUS,
  createHistoryEntry,
  errorResponse,
  formatVolunteerClaimPayload,
  HISTORY_EVENT,
  isBatchExpired,
  isMultiItemBatch,
  json,
  parseClaimAction,
  pluralizeTrays,
} from "../lib/domain.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, claimId, error } = parseClaimAction(event);
  if (error) return errorResponse(400, error);

  const now = Date.now();
  let current;
  try {
    current = await getBatchConsistent(batchId);
  } catch (err) {
    console.error(`Failed to read batch ${batchId} for cancel:`, err);
    return errorResponse(500, "Failed to read batch state");
  }

  if (!current) return errorResponse(404, "Batch not found");
  if (!isMultiItemBatch(current)) return json(409, { error: "Legacy batch does not support per-claim cancellation" });
  const claim = current.claims?.[claimId];
  if (!claim) return errorResponse(404, "Claim not found");
  if (claim.volunteerId !== volunteerId) return json(403, { error: "Claim belongs to a different volunteer", currentStatus: claim.status, claimedBy: claim.volunteerId });
  if (isBatchExpired(current, now)) return json(409, { error: "Batch has expired", currentStatus: BATCH_STATUS.EXPIRED, expiresAt: current.expiresAt });
  if (claim.status !== CLAIM_STATUS.CLAIMED) return json(409, { error: `Claim cannot be cancelled from status ${claim.status}`, currentStatus: claim.status });

  const refundItems = Object.entries(claim.items || {})
    .filter(([, qty]) => typeof qty === "number" && qty > 0)
    .map(([itemId, qty]) => ({ itemId, qty }));
  const traysCount = Number(claim.traysCount ?? 0);
  const summary = refundItems.map(({ itemId, qty }) => `${qty}x ${current.items[itemId]?.name || itemId}`).join(", ");

  let updated;
  try {
    updated = (
      await getDdb().send(
        new UpdateCommand(
          buildClaimRefundUpdateParams({
            tableName: process.env.TABLE_NAME,
            batchId,
            claimId,
            volunteerId,
            refundItems,
            traysCount,
            nextStatus: CLAIM_STATUS.CANCELLED,
            timestampField: "cancelledAt",
            historyEntry: createHistoryEntry({ event: HISTORY_EVENT.CANCELLED, at: now, actor: volunteerId, note: `${volunteerId} released ${traysCount} trays (${summary}) [${claimId}]` }),
            now,
          })
        )
      )
    ).Attributes;
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") return json(409, { error: "Claim was already cancelled, released, checked in, or expired" });
    console.error(`Failed to cancel claim ${claimId} on batch ${batchId}:`, err);
    return errorResponse(500, "Failed to cancel claim");
  }

  await publishBatchAlert({
    batch: updated,
    subject: `ZeroWaste Re-Alert: ${updated.venueName} (${traysCount} ${pluralizeTrays(traysCount)} released)`,
    intro: "A volunteer voluntarily released reserved trays early and they are available for pickup again.",
    releasedItems: refundItems.map(({ itemId, qty }) => ({ itemId, name: updated.items?.[itemId]?.name || itemId, qty })),
    logContext: "early cancel re-alert",
  });

  return json(200, formatVolunteerClaimPayload(updated, claimId));
};
