import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getDdb } from "../lib/clients.mjs";
import { json, errorResponse } from "../lib/response.mjs";
import { formatBatch } from "../lib/batches.mjs";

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
    const rawItems = [];
    let exclusiveStartKey;

    do {
      const remaining = limit - rawItems.length;
      const response = await getDdb().send(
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
        rawItems.push(...response.Items);
      }

      exclusiveStartKey = response.LastEvaluatedKey;
    } while (exclusiveStartKey && rawItems.length < limit);

    const now = Date.now();
    return json(200, {
      serverTime: now,
      batches: rawItems.map((item) =>
        formatBatch(item, { includeHostFields, now })
      ),
    });
  } catch (err) {
    console.error("Failed to query batches from DynamoDB:", err);
    return errorResponse(500, "Failed to list batches");
  }
};
