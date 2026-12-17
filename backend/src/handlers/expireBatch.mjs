import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async (event) => {
  const { batchId } = event || {};

  if (!batchId) {
    console.error("Invalid expireBatch event payload:", event);
    return {
      expired: false,
      batchId: null,
      reason: "invalid_input",
    };
  }

  const now = Date.now();

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #s = :expired, traysAvailable = :zero, claimExpiresAt = :nullVal, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND (#s = :open OR #s = :claimed)",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":expired": "EXPIRED",
          ":open": "OPEN",
          ":claimed": "CLAIMED",
          ":zero": 0,
          ":nullVal": null,
          ":emptyList": [],
          ":historyEntry": [
            {
              event: "EXPIRED",
              at: now,
              actor: "system",
              note: "Expired after food safety window elapsed",
            },
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );

    return { expired: true, batchId };
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") {
      return {
        expired: false,
        batchId,
        reason: "already_checked_in_delivered_or_expired",
      };
    }

    console.error(`Failed to expire batch ${batchId}:`, err);
    throw err;
  }
};
