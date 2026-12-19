import { requireGroup, ROLE_GROUPS } from "../lib/auth.mjs";
import { transitionVolunteerClaim } from "../lib/aws.mjs";
import { CLAIM_STATUS, errorResponse, HISTORY_EVENT, parseClaimAction } from "../lib/domain.mjs";

export const handler = async (event) => {
  const authRes = requireGroup(event, ROLE_GROUPS.VOLUNTEERS);
  if (!authRes.ok) return authRes.response;

  const { batchId, claimId, error } = parseClaimAction(event);
  if (error) return errorResponse(400, error);

  const volunteerId = authRes.auth.username;
  return transitionVolunteerClaim({
    batchId, claimId, volunteerId, now: Date.now(), fromStatus: CLAIM_STATUS.CHECKED_IN, toStatus: CLAIM_STATUS.DELIVERED, timeField: "deliveredAt",
    historyEvent: HISTORY_EVENT.DELIVERED, note: `${volunteerId} completed delivery [${claimId}]`,
    label: "delivery", wrongVolError: "Only the claiming volunteer can deliver this claim",
  });
};
