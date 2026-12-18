import { useMemo, useRef, useState } from "react";
import { DispatchMap } from "./Maps.jsx";
import BatchCard from "./BatchCard.jsx";
import {
  computeDispatchStats,
  filterAndSortBatches,
  hasValidCoords,
  haversineKm,
  requestCurrentLocation,
} from "../utils/core.js";

const IMPACT_CARDS = [
  ["openNow", "Open Batches", " impact-card__value--amber"],
  ["traysAvailable", "Trays Available", ""],
  ["inTransitTrays", "In-Transit Trays", " impact-card__value--royal"],
  ["traysRescued", "Trays Rescued", " impact-card__value--emerald"],
];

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

  const stats = useMemo(() => computeDispatchStats(batches), [batches]);
  const distanceMap = useMemo(() => {
    const map = new Map();
    if (!userLocation) return map;
    for (const b of batches) if (hasValidCoords(b)) map.set(b.batchId, haversineKm(userLocation, b));
    return map;
  }, [batches, userLocation]);

  const visibleBatches = useMemo(
    () => filterAndSortBatches({ batches, filterMode, sortMode, distanceMap }),
    [batches, filterMode, sortMode, distanceMap]
  );

  const handleLocateUser = async () => {
    setLocating(true);
    setLocationError(null);
    const res = await requestCurrentLocation({
      deniedFallbackMessage: "Location access denied. Distances require browser location permission.",
    });
    setLocating(false);
    if (!res.ok) return setLocationError(res.error);
    setUserLocation(res.coords);
    setSortMode("nearest");
  };

  const handleSelectBatch = (batchId, opts = {}) => {
    setSelectedBatchId(batchId);
    if (opts.fromMap) cardRefs.current.get(batchId)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const filters = [
    ["active", "Active"],
    ["delivered", "Delivered"],
    ["all", `All (${batches.length})`],
  ];

  return (
    <section aria-label="Volunteer Dispatch">
      <div className="impact-strip">
        {IMPACT_CARDS.map(([key, label, mod]) => (
          <div key={key} className="impact-card">
            <div className="impact-card__label">{label}</div>
            <div className={`impact-card__value${mod}`}>{stats[key]}</div>
          </div>
        ))}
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
              {filters.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={filterMode === id}
                  className={`filter-pill ${filterMode === id ? "filter-pill--active" : ""}`}
                  onClick={() => setFilterMode(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            <label className="sort-control">
              <span>Sort</span>
              <select className="field-select" value={sortMode} onChange={(e) => setSortMode(e.target.value)}>
                <option value="nearest">{userLocation ? "Nearest First" : "Nearest First (enable GPS)"}</option>
                <option value="expiring">Expiring Soon</option>
                <option value="newest">Newest</option>
              </select>
            </label>
          </div>

          {loading && !batches.length ? (
            <div className="empty-state">
              <p className="empty-state__title">Loading live pickup feed...</p>
              <p className="empty-state__text">Connecting to the DynamoDB dispatch index in ap-southeast-2.</p>
            </div>
          ) : !visibleBatches.length ? (
            <div className="empty-state">
              <p className="empty-state__title">No batches match this filter</p>
              <p className="empty-state__text">Switch to All to inspect historical batches or post a new multi-dish batch from the Host Portal.</p>
            </div>
          ) : (
            <div className="batch-list">
              {visibleBatches.map((batch) => (
                <BatchCard
                  key={batch.batchId}
                  batch={batch}
                  nowMs={nowMs}
                  volunteerId={volunteerId}
                  distanceKm={distanceMap.has(batch.batchId) ? distanceMap.get(batch.batchId) : null}
                  isSelected={selectedBatchId === batch.batchId}
                  onSelect={(id) => handleSelectBatch(id)}
                  onClaim={onClaim}
                  onCancel={onCancel}
                  onCheckin={onCheckin}
                  onDeliver={onDeliver}
                  busyAction={busyByBatch[batch.batchId]}
                  cardRef={(node) => (node ? cardRefs.current.set(batch.batchId, node) : cardRefs.current.delete(batch.batchId))}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
