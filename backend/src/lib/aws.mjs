import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { buildAlertDishLines, buildMapsDirectionsUrl, createHistoryEntry, errorResponse, formatVolunteerClaimPayload, json, SNS_MAX_SUBJECT_LEN } from "./domain.mjs";

let ddb, sns, sfn, cognito;
export const getDdb = () => (ddb ??= DynamoDBDocumentClient.from(new DynamoDBClient({})));
export const getSns = () => (sns ??= new SNSClient({}));
export const getSfn = () => (sfn ??= new SFNClient({}));
export const getCognito = () => (cognito ??= new CognitoIdentityProviderClient({}));

export async function getBatchConsistent(batchId) {
  const { Item } = await getDdb().send(new GetCommand({ TableName: process.env.TABLE_NAME, Key: { batchId }, ConsistentRead: true }));
  return Item ?? null;
}

export async function inspectBatchOnConflict(batchId, logLabel, classify) {
  try {
    const item = await getBatchConsistent(batchId);
    return item ? classify(item) : errorResponse(404, "Batch not found");
  } catch (err) {
    console.error(`Failed to inspect batch ${batchId} after ${logLabel} conflict:`, err);
    return errorResponse(500, "Failed to verify batch state");
  }
}

export async function transitionVolunteerClaim({ batchId, claimId, volunteerId, now, fromStatus, toStatus, timeField, historyEvent, note, extraSet = "", extraCond = "", extraNames = {}, extraValues = {}, label, wrongVolError, classifyExtra }) {
  try {
    const res = await getDdb().send(new UpdateCommand({
      TableName: process.env.TABLE_NAME,
      Key: { batchId },
      UpdateExpression: `SET #claims.#claimId.#s = :to, #claims.#claimId.${timeField} = :now${extraSet}, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)`,
      ConditionExpression: `attribute_exists(batchId)${extraCond} AND attribute_exists(#claims.#claimId) AND #claims.#claimId.#s = :from AND #claims.#claimId.volunteerId = :volunteerId`,
      ExpressionAttributeNames: { "#claims": "claims", "#claimId": claimId, "#s": "status", "#h": "history", ...extraNames },
      ExpressionAttributeValues: { ":from": fromStatus, ":to": toStatus, ":volunteerId": volunteerId, ":now": now, ":emptyList": [], ":historyEntry": [createHistoryEntry({ event: historyEvent, at: now, actor: volunteerId, note })], ...extraValues },
      ReturnValues: "ALL_NEW",
    }));
    return json(200, formatVolunteerClaimPayload(res.Attributes, claimId));
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to ${label} claim ${claimId} on batch ${batchId}:`, err);
      return errorResponse(500, `Failed to ${label} claim`);
    }
    return inspectBatchOnConflict(batchId, label, (item) => {
      if (!item.claims || typeof item.claims !== "object") return json(409, { error: `Legacy batch does not support per-claim ${label}` });
      const claim = item.claims[claimId];
      if (!claim) return errorResponse(404, "Claim not found");
      if (claim.status === fromStatus && claim.volunteerId !== volunteerId) return json(403, { error: wrongVolError, currentStatus: claim.status, claimedBy: claim.volunteerId });
      return classifyExtra?.(item, claim) ?? json(409, { error: `Claim cannot be ${label === "delivery" ? "delivered" : "checked in"} from status ${claim.status}`, currentStatus: claim.status });
    });
  }
}

export async function startWorkflow(stateMachineArn, input, label) {
  if (!stateMachineArn) { console.error(`State machine ARN missing for ${label}`); return null; }
  try {
    return (await getSfn().send(new StartExecutionCommand({ stateMachineArn, input: JSON.stringify(input) }))).executionArn ?? null;
  } catch (err) { console.error(`Failed to start workflow (${label}):`, err); return null; }
}

export async function publishBatchAlert({ batch, subject, intro, expiryWindow, releasedItems, logContext }) {
  const lines = [intro, "", `Venue: ${batch.venueName}`, `Location: ${batch.location || "Not specified"}`, ...buildAlertDishLines(batch, releasedItems), `Total Trays Available: ${batch.traysAvailable ?? batch.traysTotal}`];
  const mapsUrl = buildMapsDirectionsUrl(batch.lat, batch.lng);
  if (mapsUrl) lines.push(`Coordinates: ${batch.lat}, ${batch.lng}`, `Navigate: ${mapsUrl}`);
  if (expiryWindow) lines.push(`Expiry Window: ${expiryWindow}`);
  lines.push(`Expires At (UTC): ${new Date(batch.expiresAt).toISOString()}`, `Batch ID: ${batch.batchId}`);
  try {
    await getSns().send(new PublishCommand({ TopicArn: process.env.ALERTS_TOPIC_ARN, Subject: subject.replace(/[\r\n]+/g, " ").slice(0, SNS_MAX_SUBJECT_LEN), Message: lines.join("\n") }));
  } catch (err) { console.error(`Failed to publish SNS alert (${logContext}) for batch ${batch.batchId}:`, err); }
}
