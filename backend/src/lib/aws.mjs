import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import {
  buildAlertDishLines,
  buildMapsDirectionsUrl,
  errorResponse,
  SNS_MAX_SUBJECT_LEN,
} from "./domain.mjs";

let ddb;
let sns;
let sfn;

export const getDdb = () => (ddb ??= DynamoDBDocumentClient.from(new DynamoDBClient({})));
export const getSns = () => (sns ??= new SNSClient({}));
export const getSfn = () => (sfn ??= new SFNClient({}));

export async function getBatchConsistent(batchId) {
  const { Item } = await getDdb().send(
    new GetCommand({ TableName: process.env.TABLE_NAME, Key: { batchId }, ConsistentRead: true })
  );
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

export async function startWorkflow(stateMachineArn, input, label) {
  if (!stateMachineArn) {
    console.error(`State machine ARN missing for ${label}`);
    return null;
  }
  try {
    const exec = await getSfn().send(
      new StartExecutionCommand({ stateMachineArn, input: JSON.stringify(input) })
    );
    return exec.executionArn ?? null;
  } catch (err) {
    console.error(`Failed to start workflow (${label}):`, err);
    return null;
  }
}

export async function publishBatchAlert({ batch, subject, intro, expiryWindow, releasedItems, logContext }) {
  const lines = [
    intro,
    "",
    `Venue: ${batch.venueName}`,
    `Location: ${batch.location || "Not specified"}`,
    ...buildAlertDishLines(batch, releasedItems),
    `Total Trays Available: ${batch.traysAvailable ?? batch.traysTotal}`,
  ];
  const mapsUrl = buildMapsDirectionsUrl(batch.lat, batch.lng);
  if (mapsUrl) lines.push(`Coordinates: ${batch.lat}, ${batch.lng}`, `Navigate: ${mapsUrl}`);
  if (expiryWindow) lines.push(`Expiry Window: ${expiryWindow}`);
  lines.push(`Expires At (UTC): ${new Date(batch.expiresAt).toISOString()}`, `Batch ID: ${batch.batchId}`);

  try {
    await getSns().send(
      new PublishCommand({
        TopicArn: process.env.ALERTS_TOPIC_ARN,
        Subject: subject.replace(/[\r\n]+/g, " ").slice(0, SNS_MAX_SUBJECT_LEN),
        Message: lines.join("\n"),
      })
    );
  } catch (err) {
    console.error(`Failed to publish SNS alert (${logContext}) for batch ${batch.batchId}:`, err);
  }
}
