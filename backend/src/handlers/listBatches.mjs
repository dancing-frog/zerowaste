import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { json, errorResponse } from "../lib/response.mjs";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async () => {
  try {
    const batches = [];
    let exclusiveStartKey;

    do {
      const response = await ddb.send(
        new ScanCommand({
          TableName: process.env.TABLE_NAME,
          ExclusiveStartKey: exclusiveStartKey,
        })
      );

      if (response.Items) {
        batches.push(...response.Items);
      }

      exclusiveStartKey = response.LastEvaluatedKey;
    } while (exclusiveStartKey);

    batches.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

    return json(200, {
      serverTime: Date.now(),
      batches,
    });
  } catch (err) {
    console.error("Failed to list batches from DynamoDB:", err);
    return errorResponse(500, "Failed to list batches");
  }
};
