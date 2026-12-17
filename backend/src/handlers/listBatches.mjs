import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

function parseLimit(rawLimit) {
  if (rawLimit === undefined || rawLimit === "") {
    return { limit: 50 };
  }
  if (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit.trim())) {
    return { error: "limit query parameter must be a positive integer" };
  }
  const parsed = Number.parseInt(rawLimit.trim(), 10);
  if (parsed < 1) {
    return { error: "limit query parameter must be at least 1" };
  }
  return { limit: Math.min(100, parsed) };
}

export const handler = async (event) => {
  const qs = event?.queryStringParameters || {};
  const { limit, error: limitError } = parseLimit(qs.limit);
  if (limitError) {
    return errorResponse(400, limitError);
  }

  const includeHostFields = qs.includeHostFields === "true";

  try {
    const batches = [];
    let exclusiveStartKey;

    do {
      const remaining = limit - batches.length;
      const response = await ddb.send(
        new QueryCommand({
          TableName: process.env.TABLE_NAME,
          IndexName: "BatchesByCreatedAt",
          KeyConditionExpression: "entityType = :et",
          ExpressionAttributeValues: { ":et": "BATCH" },
          ScanIndexForward: false,
          Limit: remaining,
          ExclusiveStartKey: exclusiveStartKey,
        })
      );

      if (response.Items) {
        batches.push(...response.Items);
      }

      exclusiveStartKey = response.LastEvaluatedKey;
    } while (exclusiveStartKey && batches.length < limit);

    const formattedBatches = includeHostFields
      ? batches
      : batches.map(stripHostFields);

    return json(200, {
      serverTime: Date.now(),
      batches: formattedBatches,
    });
  } catch (err) {
    console.error("Failed to query batches from DynamoDB:", err);
    return errorResponse(500, "Failed to list batches");
  }
};
