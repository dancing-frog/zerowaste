import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { PublishCommand } from "@aws-sdk/client-sns";
import { getDdb, getSns } from "./clients.mjs";

export function historyEntry(event, at, actor, note) {
  return { event, at, actor, note };
}

export async function getBatchConsistent(batchId) {
  const { Item } = await getDdb().send(
    new GetCommand({
      TableName: process.env.TABLE_NAME,
      Key: { batchId },
      ConsistentRead: true,
    })
  );
  return Item ?? null;
}

export async function publishBatchAlert({
  batch,
  subject,
  intro,
  expiryWindow,
  logContext,
}) {
  const cleanSubject = subject.replace(/[\r\n]+/g, " ").slice(0, 100);
  const traysCount = batch.traysAvailable ?? batch.traysTotal;

  const messageLines = [
    intro,
    "",
    `Venue: ${batch.venueName}`,
    `Location: ${batch.location || "Not specified"}`,
    `Food Summary: ${batch.foodSummary}`,
    `Trays Available: ${traysCount}`,
  ];

  if (expiryWindow) {
    messageLines.push(`Expiry Window: ${expiryWindow}`);
  }

  messageLines.push(
    `Expires At (UTC): ${new Date(batch.expiresAt).toISOString()}`,
    `Batch ID: ${batch.batchId}`
  );

  try {
    await getSns().send(
      new PublishCommand({
        TopicArn: process.env.ALERTS_TOPIC_ARN,
        Subject: cleanSubject,
        Message: messageLines.join("\n"),
      })
    );
  } catch (err) {
    console.error(
      `Failed to publish SNS alert (${logContext}) for batch ${batch.batchId}:`,
      err
    );
  }
}
