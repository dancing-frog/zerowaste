import { useMemo, useRef, useState } from "react";
import { DispatchMap } from "./Maps.jsx";
import BatchCard, { PastOrderCard } from "./BatchCard.jsx";
import { computeDispatchStats, getVolunteerActiveBatches, getVolunteerPastOrders, hasValidCoords, haversineKm, requestCurrentLocation } from "../utils/core.js";

const IMPACT_METRICS = [
  ["openNow", "Open Batches", " impact-metric__value--amber"],
  ["traysAvailable", "Trays Available", ""],
  ["inTransitTrays", "In-Transit Trays", " impact-metric__value--royal"],
  ["traysRescued", "Trays Rescued", " impact-metric__value--emerald"],
];

export default function VolunteerDispatch({ batches, loading, nowMs, volunteerId, busyByBatch, onClaim, onCancel, onCheckin, onDeliver }) {
  const [feedTab, setFeedTab] = useState("active");
  const [sortMode, setSortMode] = useState("newest");
  const [selectedBatchId, setSelectedBatchId] = useState(null);
  const [expandedBatchId, setExpandedBatchId] = useState(null);
  const [userLocation, setUserLocation] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState(null);
  const cardRefs = useRef(new Map());

  const activeVolunteer = volunteerId.trim();
  const stats = useMemo(() => computeDispatchStats(batches), [batches]);

  const distanceMap = useMemo(() => {
    const map = new Map();
    if (userLocation) for (const b of batches) if (hasValidCoords(b)) map.set(b.batchId, haversineKm(userLocation, b));
    return map;
  }, [batches, userLocation]);

  const activeBatches = useMemo(
    () => getVolunteerActiveBatches({ batches, volunteerId: activeVolunteer, sortMode, distanceMap }),
    [batches, activeVolunteer, sortMode, distanceMap]
  );

  const pastOrders = useMemo(() => getVolunteerPastOrders(batches, activeVolunteer), [batches, activeVolunteer]);

  const mapBatches = useMemo(() => {
    if (feedTab === "active") return activeBatches;
    const seen = new Set(), unique = [];
    for (const { batch } of pastOrders) {
      if (!seen.has(batch.batchId)) { seen.add(batch.batchId); unique.push(batch); }
    }
    return unique;
  }, [feedTab, activeBatches, pastOrders]);

  const handleLocateUser = async () => {
    setLocating(true); setLocationError(null);
    const res = await requestCurrentLocation({ deniedFallbackMessage: "Location access denied. Distances require browser location permission." });
    setLocating(false);
    if (!res.ok) return setLocationError(res.error);
    setUserLocation(res.coords); setSortMode("nearest");
  };

  const handleSelectBatch = (batchId, opts = {}) => {
    setSelectedBatchId(batchId);
    if (opts.fromMap) cardRefs.current.get(batchId)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const handleToggleExpand = (batchId) => {
    setSelectedBatchId(batchId);
    setExpandedBatchId((prev) => (prev === batchId ? null : batchId));
  };

  const setCardNode = (batchId) => (node) => {
    if (node) cardRefs.current.set(batchId, node);
    else cardRefs.current.delete(batchId);
  };

  return (
    <section aria-label="Volunteer Dispatch">
      <div className="impact-bar" aria-label="Dispatch summary">
        {IMPACT_METRICS.map(([key, label, mod]) => (
          <div key={key} className="impact-metric">
            <span className="impact-metric__label">{label}</span>
            <span className={`impact-metric__value mono${mod}`}>{stats[key]}</span>
          </div>
        ))}
      </div>

      <div className="dispatch-grid">
        <div className="dispatch-map-col">
          <DispatchMap
            batches={mapBatches}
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
          <div className="feed-header">
            <div className="feed-tabs" role="tablist" aria-label="Volunteer feed view">
              <button
                type="button"
                role="tab"
                aria-selected={feedTab === "active"}
                className={`feed-tab${feedTab === "active" ? " feed-tab--active" : ""}`}
                onClick={() => setFeedTab("active")}
              >
                Active
                <span className="feed-tab__count mono">{activeBatches.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={feedTab === "past"}
                className={`feed-tab${feedTab === "past" ? " feed-tab--active" : ""}`}
                onClick={() => { setFeedTab("past"); setExpandedBatchId(null); }}
              >
                Past Orders
                {pastOrders.length > 0 && <span className="feed-tab__count mono">{pastOrders.length}</span>}
              </button>
            </div>

            {feedTab === "active" && (
              <label className="sort-control">
                <span>Sort</span>
                <select className="field-select" value={sortMode} onChange={(e) => setSortMode(e.target.value)}>
                  <option value="nearest">{userLocation ? "Nearest First" : "Nearest First (enable GPS)"}</option>
                  <option value="expiring">Expiring Soon</option>
                  <option value="newest">Newest</option>
                </select>
              </label>
            )}
          </div>

          {loading && !batches.length ? (
            <div className="empty-state">
              <p className="empty-state__title">Loading live pickup feed...</p>
              <p className="empty-state__text">Connecting to the DynamoDB dispatch index in ap-southeast-2.</p>
            </div>
          ) : feedTab === "active" ? (
            !activeBatches.length ? (
              <div className="empty-state">
                <p className="empty-state__title">No active pickups right now</p>
                <p className="empty-state__text">Open surplus batches and your in-progress pickups will appear here automatically.</p>
              </div>
            ) : (
              <div className="batch-list">
                {activeBatches.map((batch) => (
                  <BatchCard
                    key={batch.batchId}
                    batch={batch}
                    nowMs={nowMs}
                    volunteerId={volunteerId}
                    distanceKm={distanceMap.has(batch.batchId) ? distanceMap.get(batch.batchId) : null}
                    isSelected={selectedBatchId === batch.batchId}
                    isExpanded={expandedBatchId === batch.batchId}
                    onSelect={(id) => handleSelectBatch(id)}
                    onToggleExpand={handleToggleExpand}
                    onCollapse={() => setExpandedBatchId((prev) => (prev === batch.batchId ? null : prev))}
                    onClaim={onClaim}
                    onCancel={onCancel}
                    onCheckin={onCheckin}
                    onDeliver={onDeliver}
                    busyAction={busyByBatch[batch.batchId]}
                    cardRef={setCardNode(batch.batchId)}
                  />
                ))}
              </div>
            )
          ) : !pastOrders.length ? (
            <div className="empty-state">
              <p className="empty-state__title">{activeVolunteer ? `No past orders for ${activeVolunteer} yet.` : "No volunteer selected."}</p>
              <p className="empty-state__text">Deliveries you complete will be listed here with the exact trays you rescued.</p>
            </div>
          ) : (
            <div className="batch-list">
              {pastOrders.map(({ batch, claim }, idx) => {
                const isFirstForBatch = pastOrders.findIndex((o) => o.batch.batchId === batch.batchId) === idx;
                return (
                  <PastOrderCard
                    key={`${batch.batchId}:${claim.claimId}`}
                    batch={batch}
                    claim={claim}
                    isSelected={selectedBatchId === batch.batchId}
                    onSelect={(id) => handleSelectBatch(id)}
                    cardRef={isFirstForBatch ? setCardNode(batch.batchId) : undefined}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
