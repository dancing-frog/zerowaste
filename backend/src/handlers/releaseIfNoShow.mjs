import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sns = new SNSClient({});

export const handler = async (event) => {
  const { batchId, volunteerId, claimedAt, traysTotal } = event || {};

  if (!batchId || !volunteerId || typeof claimedAt !== "number") {
    console.error("Invalid releaseIfNoShow event payload:", event);
    return {
      released: false,
      batchId: batchId ?? null,
      reason: "invalid_input",
    };
  }

  const now = Date.now();

  let releasedBatch;
  try {
    const result = await ddb.send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #s = :open, claimedBy = :nullVal, claimedAt = :nullVal, claimExpiresAt = :nullVal, traysAvailable = :traysTotal, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND #s = :claimed AND claimedBy = :volunteerId AND claimedAt = :claimedAt AND expiresAt > :now",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":open": "OPEN",
          ":claimed": "CLAIMED",
          ":volunteerId": volunteerId,
          ":claimedAt": claimedAt,
          ":traysTotal": traysTotal,
          ":nullVal": null,
          ":now": now,
          ":emptyList": [],
          ":historyEntry": [
            {
              event: "AUTO_RELEASED_NOSHOW",
              at: now,
              actor: "system",
              note: `Auto-released after check-in timeout for ${volunteerId}`,
            },
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );

    releasedBatch = result.Attributes;
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") {
      return {
        released: false,
        batchId,
        reason: "already_checked_in_or_changed",
      };
    }

    console.error(`Failed to release no-show batch ${batchId}:`, err);
    throw err;
  }

  const traysAvailable = releasedBatch.traysAvailable ?? traysTotal;
  const trayLabel = traysAvailable === 1 ? "tray" : "trays";
  const subject = `ZeroWaste Re-Alert: ${releasedBatch.venueName} available again (${traysAvailable} ${trayLabel})`
    .replace(/[\r\n]+/g, " ")
    .slice(0, 100);

  const messageLines = [
    "A previously claimed food rescue batch was auto-released due to a check-in no-show and is available for pickup again.",
    "",
    `Venue: ${releasedBatch.venueName}`,
    `Location: ${releasedBatch.location || "Not specified"}`,
    `Food Summary: ${releasedBatch.foodSummary}`,
    `Trays Available: ${traysAvailable}`,
    `Expires At (UTC): ${new Date(releasedBatch.expiresAt).toISOString()}`,
    `Batch ID: ${batchId}`,
  ];

  try {
    await sns.send(
      new PublishCommand({
        TopicArn: process.env.ALERTS_TOPIC_ARN,
        Subject: subject,
        Message: messageLines.join("\n"),
      })
    );
  } catch (snsErr) {
    console.error(
      `Failed to publish SNS re-alert for released batch ${batchId}:`,
      snsErr
    );
  }

  return { released: true, batchId };
};
