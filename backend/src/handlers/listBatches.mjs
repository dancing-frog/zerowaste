import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { requireAuth } from "../lib/auth.mjs";
import { getDdb } from "../lib/aws.mjs";
import { DEFAULT_LIST_LIMIT, ENTITY_TYPE_BATCH, errorResponse, formatBatch, GSI_BATCHES_BY_CREATED_AT, json, MAX_LIST_LIMIT } from "../lib/domain.mjs";

function parseLimit(raw) {
  if (raw === undefined || raw === "") return { limit: DEFAULT_LIST_LIMIT };
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) return { error: "limit query parameter must be a positive integer" };
  const n = Number.parseInt(raw.trim(), 10);
  return n < 1 ? { error: "limit query parameter must be at least 1" } : { limit: Math.min(MAX_LIST_LIMIT, n) };
}

export const handler = async (event) => {
  const authRes = requireAuth(event);
  if (!authRes.ok) return authRes.response;

  const qs = event?.queryStringParameters || {};
  const { limit, error } = parseLimit(qs.limit);
  if (error) return errorResponse(400, error);
  const includeHostFields = qs.includeHostFields === "true";
  if (includeHostFields && !authRes.auth.isHost) return errorResponse(403, "Host role required for host fields");
  const showHostFields = includeHostFields && authRes.auth.isHost;
  try {
    const items = [];
    let ExclusiveStartKey;
    do {
      const res = await getDdb().send(new QueryCommand({
        TableName: process.env.TABLE_NAME, IndexName: GSI_BATCHES_BY_CREATED_AT, KeyConditionExpression: "entityType = :et",
        ExpressionAttributeValues: { ":et": ENTITY_TYPE_BATCH }, ScanIndexForward: false, Limit: limit - items.length, ExclusiveStartKey,
      }));
      if (res.Items) items.push(...res.Items);
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey && items.length < limit);
    return json(200, { serverTime: Date.now(), batches: items.map((item) => formatBatch(item, { includeHostFields: showHostFields })) });
  } catch (err) { console.error("Failed to query batches from DynamoDB:", err); return errorResponse(500, "Failed to list batches"); }
};
