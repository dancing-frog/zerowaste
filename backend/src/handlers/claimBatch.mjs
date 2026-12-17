import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sfn = new SFNClient({});

function parseVolunteerInput(event) {
  const rawBatchId = event?.pathParameters?.batchId;
  const batchId = typeof rawBatchId === "string" ? rawBatchId.trim() : "";
  if (!batchId) {
    return { error: "batchId path parameter is required" };
  }

  if (!event?.body) {
    return { error: "Request body is required" };
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { error: "Request body must be valid JSON" };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "Request body must be a JSON object" };
  }

  if (
    typeof parsed.volunteerId !== "string" ||
    parsed.volunteerId.trim().length === 0
  ) {
    return { error: "volunteerId is required and must be a non-empty string" };
  }

  return { batchId, volunteerId: parsed.volunteerId.trim() };
}

export const handler = async (event) => {
  const { batchId, volunteerId, error: inputError } =
    parseVolunteerInput(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  const now = Date.now();

  try {
    const result = await ddb.send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { batchId },
        UpdateExpression:
          "SET #s = :claimed, claimedBy = :volunteerId, claimedAt = :now, traysAvailable = :zero, #h = list_append(if_not_exists(#h, :emptyList), :historyEntry)",
        ConditionExpression:
          "attribute_exists(batchId) AND #s = :open AND expiresAt > :now",
        ExpressionAttributeNames: { "#s": "status", "#h": "history" },
        ExpressionAttributeValues: {
          ":open": "OPEN",
          ":claimed": "CLAIMED",
          ":volunteerId": volunteerId,
          ":now": now,
          ":zero": 0,
          ":emptyList": [],
          ":historyEntry": [
            {
              event: "CLAIMED",
              at: now,
              actor: volunteerId,
              note: `Claimed by ${volunteerId}`,
            },
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );

    let finalBatch = result.Attributes;
    const waitSeconds = finalBatch.demoMode ? 20 : 900;
    const claimExpiresAt = now + waitSeconds * 1000;

    try {
      const claimExpiryResult = await ddb.send(
        new UpdateCommand({
          TableName: process.env.TABLE_NAME,
          Key: { batchId },
          UpdateExpression: "SET claimExpiresAt = :claimExpiresAt",
          ConditionExpression:
            "#s = :claimed AND claimedBy = :volunteerId AND claimedAt = :now",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":claimExpiresAt": claimExpiresAt,
            ":claimed": "CLAIMED",
            ":volunteerId": volunteerId,
            ":now": now,
          },
          ReturnValues: "ALL_NEW",
        })
      );
      finalBatch = claimExpiryResult.Attributes;
    } catch (claimExpiryErr) {
      if (claimExpiryErr?.name !== "ConditionalCheckFailedException") {
        console.error(
          `Failed to set claimExpiresAt for batch ${batchId}:`,
          claimExpiryErr
        );
      }
    }

    let noShowExecutionArn = null;
    if (process.env.NOSHOW_STATE_MACHINE_ARN) {
      try {
        const exec = await sfn.send(
          new StartExecutionCommand({
            stateMachineArn: process.env.NOSHOW_STATE_MACHINE_ARN,
            input: JSON.stringify({
              batchId,
              volunteerId,
              claimedAt: now,
              traysTotal: finalBatch.traysTotal,
              waitSeconds,
            }),
          })
        );
        noShowExecutionArn = exec.executionArn ?? null;
      } catch (sfnErr) {
        console.error(
          `Failed to start no-show state machine for batch ${batchId}:`,
          sfnErr
        );
      }
    } else {
      console.error("NOSHOW_STATE_MACHINE_ARN is not configured");
    }

    return json(200, {
      batch: stripHostFields(finalBatch),
      noShowExecutionArn,
    });
  } catch (err) {
    if (err?.name !== "ConditionalCheckFailedException") {
      console.error(`Failed to claim batch ${batchId}:`, err);
      return errorResponse(500, "Failed to claim batch");
    }

    try {
      const { Item: item } = await ddb.send(
        new GetCommand({
          TableName: process.env.TABLE_NAME,
          Key: { batchId },
          ConsistentRead: true,
        })
      );

      if (!item) {
        return errorResponse(404, "Batch not found");
      }

      if (item.expiresAt <= now || item.status === "EXPIRED") {
        return json(409, {
          error: "Batch has expired",
          currentStatus: item.status,
          expiresAt: item.expiresAt,
        });
      }

      return json(409, {
        error: "Batch already claimed by another volunteer",
        currentStatus: item.status,
        claimedBy: item.claimedBy,
      });
    } catch (lookupErr) {
      console.error(
        `Failed to inspect batch ${batchId} after claim conflict:`,
        lookupErr
      );
      return errorResponse(500, "Failed to verify batch state");
    }
  }
};
