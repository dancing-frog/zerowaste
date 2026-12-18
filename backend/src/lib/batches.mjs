import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { PublishCommand } from "@aws-sdk/client-sns";
import { getDdb, getSns } from "./clients.mjs";
import { stripHostFields } from "./response.mjs";

export function historyEntry(event, at, actor, note) {
  return { event, at, actor, note };
}

export function buildMapsDirectionsUrl(lat, lng) {
  if (
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    typeof lng !== "number" ||
    !Number.isFinite(lng)
  ) {
    return null;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${lat}%2C${lng}`;
}

export function buildFoodSummary(itemsList) {
  if (!Array.isArray(itemsList) || itemsList.length === 0) {
    return "";
  }
  return itemsList.map((it) => `${it.traysTotal}x ${it.name}`).join(", ");
}

export function formatBatch(raw, { includeHostFields = false } = {}) {
  if (!raw || typeof raw !== "object") {
    return raw;
  }

  const base = includeHostFields ? { ...raw } : stripHostFields(raw);
  const isMultiItem =
    raw.items && typeof raw.items === "object" && !Array.isArray(raw.items);

  if (!isMultiItem) {
    const legacyTotal = Number(raw.traysTotal ?? 0);
    const legacyAvailable = Number(raw.traysAvailable ?? 0);
    return {
      ...base,
      isLegacy: true,
      itemsList: [
        {
          itemId: "legacy",
          name: raw.foodSummary || "Surplus Food",
          traysTotal: legacyTotal,
          traysAvailable: legacyAvailable,
        },
      ],
      claimsList: [],
      traysDelivered: raw.status === "DELIVERED" ? legacyTotal : 0,
      traysCheckedIn: raw.status === "CHECKED_IN" ? legacyTotal : 0,
      traysClaimed: raw.status === "CLAIMED" ? legacyTotal : 0,
    };
  }

  const rawItemKeys = Object.keys(raw.items);
  const orderedIds = Array.isArray(raw.itemOrder)
    ? [
        ...raw.itemOrder.filter((id) => raw.items[id]),
        ...rawItemKeys.filter((id) => !raw.itemOrder.includes(id)),
      ]
    : rawItemKeys;

  const itemsList = orderedIds.map((id) => raw.items[id]);
  const claimsMap =
    raw.claims && typeof raw.claims === "object" && !Array.isArray(raw.claims)
      ? raw.claims
      : {};

  const claimsList = Object.values(claimsMap)
    .sort((a, b) => (a.claimedAt ?? 0) - (b.claimedAt ?? 0))
    .map((claim) => {
      const claimItems = claim.items && typeof claim.items === "object" ? claim.items : {};
      const seen = new Set();
      const itemBreakdown = [];

      for (const id of orderedIds) {
        const qty = claimItems[id];
        if (typeof qty === "number" && qty > 0) {
          seen.add(id);
          itemBreakdown.push({
            itemId: id,
            name: raw.items[id]?.name || id,
            qty,
          });
        }
      }

      for (const [id, qty] of Object.entries(claimItems)) {
        if (!seen.has(id) && typeof qty === "number" && qty > 0) {
          itemBreakdown.push({
            itemId: id,
            name: raw.items[id]?.name || id,
            qty,
          });
        }
      }

      return { ...claim, itemBreakdown };
    });

  let traysDelivered = 0;
  let traysCheckedIn = 0;
  let traysClaimed = 0;
  let hasClaimed = false;
  let hasCheckedIn = false;

  for (const claim of claimsList) {
    const count = Number(claim.traysCount ?? 0);
    if (claim.status === "DELIVERED") {
      traysDelivered += count;
    } else if (claim.status === "CHECKED_IN") {
      traysCheckedIn += count;
      hasCheckedIn = true;
    } else if (claim.status === "CLAIMED") {
      traysClaimed += count;
      hasClaimed = true;
    }
  }

  const traysTotal = Number(raw.traysTotal ?? 0);
  const traysAvailable = Number(raw.traysAvailable ?? 0);
  const isExpired = raw.expired === true;

  let status;
  if (traysDelivered === traysTotal && traysTotal > 0) {
    status = "DELIVERED";
  } else if (isExpired) {
    if (hasCheckedIn) {
      status = "CHECKED_IN";
    } else if (traysDelivered > 0) {
      status = "PARTIALLY_DELIVERED";
    } else {
      status = "EXPIRED";
    }
  } else if (traysAvailable === traysTotal) {
    status = "OPEN";
  } else if (traysAvailable > 0) {
    status = "PARTIALLY_CLAIMED";
  } else if (hasClaimed) {
    status = "CLAIMED";
  } else if (hasCheckedIn) {
    status = "CHECKED_IN";
  } else {
    status = "DELIVERED";
  }

  return {
    ...base,
    isLegacy: false,
    expired: isExpired,
    items: raw.items,
    itemOrder: orderedIds,
    itemsList,
    claims: claimsMap,
    claimsList,
    traysDelivered,
    traysCheckedIn,
    traysClaimed,
    status,
  };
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
  releasedItems,
  logContext,
}) {
  const cleanSubject = subject.replace(/[\r\n]+/g, " ").slice(0, 100);
  const traysCount = batch.traysAvailable ?? batch.traysTotal;

  const messageLines = [
    intro,
    "",
    `Venue: ${batch.venueName}`,
    `Location: ${batch.location || "Not specified"}`,
  ];

  if (Array.isArray(releasedItems) && releasedItems.length > 0) {
    messageLines.push("Released Dishes:");
    for (const item of releasedItems) {
      const unit = item.qty === 1 ? "tray" : "trays";
      messageLines.push(`- ${item.name}: ${item.qty} ${unit}`);
    }
  } else if (batch.items && typeof batch.items === "object") {
    const orderedIds = Array.isArray(batch.itemOrder)
      ? batch.itemOrder.filter((id) => batch.items[id])
      : Object.keys(batch.items);
    if (orderedIds.length > 0) {
      messageLines.push("Available Dishes:");
      for (const id of orderedIds) {
        const dish = batch.items[id];
        const qty = dish.traysAvailable ?? dish.traysTotal;
        const unit = qty === 1 ? "tray" : "trays";
        messageLines.push(`- ${dish.name}: ${qty} ${unit}`);
      }
    }
  } else if (batch.foodSummary) {
    messageLines.push(`Food Summary: ${batch.foodSummary}`);
  }

  messageLines.push(`Total Trays Available: ${traysCount}`);

  const mapsUrl = buildMapsDirectionsUrl(batch.lat, batch.lng);
  if (mapsUrl) {
    messageLines.push(
      `Coordinates: ${batch.lat}, ${batch.lng}`,
      `Navigate: ${mapsUrl}`
    );
  }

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
