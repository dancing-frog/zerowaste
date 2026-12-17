import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { StartExecutionCommand } from "@aws-sdk/client-sfn";
import { getDdb, getSfn } from "../lib/clients.mjs";
import { json, errorResponse, stripHostFields } from "../lib/response.mjs";
import { parseVolunteerAction } from "../lib/request.mjs";
import { getBatchConsistent, historyEntry } from "../lib/batches.mjs";

export const handler = async (event) => {
  const { batchId, volunteerId, error: inputError } =
    parseVolunteerAction(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  const now = Date.now();
  const ddb = getDdb();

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
            historyEntry(
              "CLAIMED",
              now,
              volunteerId,
              `Claimed by ${volunteerId}`
            ),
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
        const exec = await getSfn().send(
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
      const item = await getBatchConsistent(batchId);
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
