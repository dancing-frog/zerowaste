import { useMemo, useRef, useState } from "react";
import DispatchMap from "./DispatchMap.jsx";
import BatchCard from "./BatchCard.jsx";
import { hasValidCoords, haversineKm, roundCoord } from "../utils/geo.js";
import "./VolunteerDispatch.css";

const ACTIVE_STATUSES = new Set([
  "OPEN",
  "PARTIALLY_CLAIMED",
  "CLAIMED",
  "CHECKED_IN",
]);
const DELIVERED_STATUSES = new Set(["DELIVERED", "PARTIALLY_DELIVERED"]);

export default function VolunteerDispatch({
  batches,
  loading,
  nowMs,
  volunteerId,
  busyByBatch,
  onClaim,
  onCancel,
  onCheckin,
  onDeliver,
}) {
  const [filterMode, setFilterMode] = useState("active");
  const [sortMode, setSortMode] = useState("newest");
  const [selectedBatchId, setSelectedBatchId] = useState(null);
  const [userLocation, setUserLocation] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState(null);
  const cardRefs = useRef(new Map());

  const stats = useMemo(() => {
    let openNow = 0;
    let traysAvailable = 0;
    let inTransitTrays = 0;
    let traysRescued = 0;

    for (const batch of batches) {
      if (
        (batch.status === "OPEN" || batch.status === "PARTIALLY_CLAIMED") &&
        !batch.expired
      ) {
        openNow += 1;
        traysAvailable += Number(batch.traysAvailable || 0);
      }
      inTransitTrays +=
        Number(batch.traysClaimed || 0) + Number(batch.traysCheckedIn || 0);
      traysRescued += Number(batch.traysDelivered || 0);
    }

    return { openNow, traysAvailable, inTransitTrays, traysRescued };
  }, [batches]);

  const distanceMap = useMemo(() => {
    const map = new Map();
    if (!userLocation) {
      return map;
    }
    for (const batch of batches) {
      if (hasValidCoords(batch)) {
        map.set(
          batch.batchId,
          haversineKm(userLocation.lat, userLocation.lng, batch.lat, batch.lng)
        );
      }
    }
    return map;
  }, [batches, userLocation]);

  const visibleBatches = useMemo(() => {
    const filtered = batches.filter((batch) => {
      if (filterMode === "active") {
        return ACTIVE_STATUSES.has(batch.status);
      }
      if (filterMode === "delivered") {
        return DELIVERED_STATUSES.has(batch.status);
      }
      return true;
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortMode === "nearest") {
        const distA = distanceMap.has(a.batchId)
          ? distanceMap.get(a.batchId)
          : Number.POSITIVE_INFINITY;
        const distB = distanceMap.has(b.batchId)
          ? distanceMap.get(b.batchId)
          : Number.POSITIVE_INFINITY;
        if (distA !== distB) {
          return distA - distB;
        }
        return (b.createdAt ?? 0) - (a.createdAt ?? 0);
      }

      if (sortMode === "expiring") {
        const aOpen =
          (a.status === "OPEN" ||
            a.status === "PARTIALLY_CLAIMED" ||
            a.status === "CLAIMED") &&
          !a.expired;
        const bOpen =
          (b.status === "OPEN" ||
            b.status === "PARTIALLY_CLAIMED" ||
            b.status === "CLAIMED") &&
          !b.expired;
        if (aOpen !== bOpen) {
          return aOpen ? -1 : 1;
        }
        return (
          (a.expiresAt ?? Number.MAX_SAFE_INTEGER) -
          (b.expiresAt ?? Number.MAX_SAFE_INTEGER)
        );
      }

      return (b.createdAt ?? 0) - (a.createdAt ?? 0);
    });

    return sorted;
  }, [batches, filterMode, sortMode, distanceMap]);

  const handleLocateUser = () => {
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by this browser.");
      return;
    }
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        const lat = roundCoord(position.coords.latitude);
        const lng = roundCoord(position.coords.longitude);
        if (lat === 0 && lng === 0) {
          setLocationError("Could not determine valid GPS coordinates.");
          return;
        }
        setUserLocation({ lat, lng });
        setSortMode("nearest");
      },
      (err) => {
        setLocating(false);
        setLocationError(
          err?.message ||
            "Location access denied. Distances require browser location permission."
        );
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSelectBatch = (batchId, options = {}) => {
    setSelectedBatchId(batchId);
    if (options.fromMap) {
      const node = cardRefs.current.get(batchId);
      if (node) {
        node.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  };

  return (
    <section aria-label="Volunteer Dispatch">
      <div className="impact-strip">
        <div className="impact-card">
          <div className="impact-card__label">Open Batches</div>
          <div className="impact-card__value impact-card__value--amber">
            {stats.openNow}
          </div>
        </div>
        <div className="impact-card">
          <div className="impact-card__label">Trays Available</div>
          <div className="impact-card__value">{stats.traysAvailable}</div>
        </div>
        <div className="impact-card">
          <div className="impact-card__label">In-Transit Trays</div>
          <div className="impact-card__value impact-card__value--royal">
            {stats.inTransitTrays}
          </div>
        </div>
        <div className="impact-card">
          <div className="impact-card__label">Trays Rescued</div>
          <div className="impact-card__value impact-card__value--emerald">
            {stats.traysRescued}
          </div>
        </div>
      </div>

      <div className="dispatch-grid">
        <div className="dispatch-map-col">
          <DispatchMap
            batches={visibleBatches}
            selectedBatchId={selectedBatchId}
            onSelectBatch={handleSelectBatch}
            userLocation={userLocation}
            onLocateUser={handleLocateUser}
            locating={locating}
            locationError={locationError}
            onDismissLocationError={() => setLocationError(null)}
          />
        </div>

        <div className="dispatch-feed-col">
          <div className="feed-controls">
            <div className="filter-pills" role="tablist" aria-label="Filter batches by status">
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === "active"}
                className={`filter-pill ${filterMode === "active" ? "filter-pill--active" : ""}`}
                onClick={() => setFilterMode("active")}
              >
                Active
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === "delivered"}
                className={`filter-pill ${filterMode === "delivered" ? "filter-pill--active" : ""}`}
                onClick={() => setFilterMode("delivered")}
              >
                Delivered
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === "all"}
                className={`filter-pill ${filterMode === "all" ? "filter-pill--active" : ""}`}
                onClick={() => setFilterMode("all")}
              >
                All ({batches.length})
              </button>
            </div>

            <label className="sort-control">
              <span>Sort</span>
              <select
                className="field-select"
                value={sortMode}
                onChange={(event) => setSortMode(event.target.value)}
              >
                <option value="nearest">
                  {userLocation ? "Nearest First" : "Nearest First (enable GPS)"}
                </option>
                <option value="expiring">Expiring Soon</option>
                <option value="newest">Newest</option>
              </select>
            </label>
          </div>

          {loading && batches.length === 0 ? (
            <div className="empty-state">
              <p className="empty-state__title">Loading live pickup feed...</p>
              <p className="empty-state__text">
                Connecting to the DynamoDB dispatch index in ap-southeast-2.
              </p>
            </div>
          ) : visibleBatches.length === 0 ? (
            <div className="empty-state">
              <p className="empty-state__title">No batches match this filter</p>
              <p className="empty-state__text">
                Switch to All to inspect historical batches or post a new multi-dish batch from the
                Host Portal.
              </p>
            </div>
          ) : (
            <div className="batch-list">
              {visibleBatches.map((batch) => (
                <BatchCard
                  key={batch.batchId}
                  batch={batch}
                  nowMs={nowMs}
                  volunteerId={volunteerId}
                  distanceKm={
                    distanceMap.has(batch.batchId) ? distanceMap.get(batch.batchId) : null
                  }
                  isSelected={selectedBatchId === batch.batchId}
                  onSelect={(id) => handleSelectBatch(id)}
                  onClaim={onClaim}
                  onCancel={onCancel}
                  onCheckin={onCheckin}
                  onDeliver={onDeliver}
                  busyAction={busyByBatch[batch.batchId]}
                  cardRef={(node) => {
                    if (node) {
                      cardRefs.current.set(batch.batchId, node);
                    } else {
                      cardRefs.current.delete(batch.batchId);
                    }
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
