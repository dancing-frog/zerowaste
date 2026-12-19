import { requireGroup, ROLE_GROUPS } from "../lib/auth.mjs";
import { transitionVolunteerClaim } from "../lib/aws.mjs";
import { BATCH_STATUS, CLAIM_STATUS, errorResponse, HISTORY_EVENT, isBatchExpired, json, parseClaimAction, parsePickupCode } from "../lib/domain.mjs";

export const handler = async (event) => {
  const authRes = requireGroup(event, ROLE_GROUPS.VOLUNTEERS);
  if (!authRes.ok) return authRes.response;

  const { batchId, claimId, data, error } = parseClaimAction(event);
  if (error) return errorResponse(400, error);
  const { pickupCode, error: pinError } = parsePickupCode(data.pickupCode);
  if (pinError) return errorResponse(400, pinError);

  const volunteerId = authRes.auth.username, now = Date.now();
  return transitionVolunteerClaim({
    batchId, claimId, volunteerId, now, fromStatus: CLAIM_STATUS.CLAIMED, toStatus: CLAIM_STATUS.CHECKED_IN, timeField: "checkedInAt",
    historyEvent: HISTORY_EVENT.CHECKED_IN, note: `${volunteerId} checked in with venue pickup PIN [${claimId}]`,
    extraSet: ", #claims.#claimId.claimExpiresAt = :nullVal",
    extraCond: " AND #expired <> :true AND expiresAt > :now AND pickupCode = :pickupCode",
    extraNames: { "#expired": "expired" }, extraValues: { ":true": true, ":pickupCode": pickupCode, ":nullVal": null },
    label: "check-in", wrongVolError: "Claim belongs to a different volunteer",
    classifyExtra: (item, claim) => {
      if (claim.status === CLAIM_STATUS.CLAIMED && claim.volunteerId === volunteerId && item.pickupCode !== pickupCode) return json(403, { error: "Invalid venue pickup PIN", currentStatus: claim.status });
      if (isBatchExpired(item, now)) return json(409, { error: "Batch has expired", currentStatus: BATCH_STATUS.EXPIRED, expiresAt: item.expiresAt });
      return null;
    },
  });
};
