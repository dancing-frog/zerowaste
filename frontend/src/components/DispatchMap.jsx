import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { hasValidCoords } from "../utils/geo.js";
import "./Map.css";

const DEFAULT_CENTER = [28.6139, 77.209];
const DEFAULT_ZOOM = 11;

function createBatchDivIcon(batch, isSelected) {
  const status = batch.status || "OPEN";
  const countLabel =
    status === "OPEN" || status === "PARTIALLY_CLAIMED"
      ? String(batch.traysAvailable ?? batch.traysTotal ?? "")
      : "";
  const selectedClass = isSelected ? " zw-pin--selected" : "";

  return L.divIcon({
    className: "zw-pin-wrapper",
    html: `<div class="zw-pin zw-pin--${status}${selectedClass}"><span class="zw-pin__inner">${countLabel}</span></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    tooltipAnchor: [0, -28],
  });
}

function createUserLocationIcon() {
  return L.divIcon({
    className: "zw-user-wrapper",
    html: `<div class="zw-user-dot"><span class="zw-user-dot__pulse"></span><span class="zw-user-dot__core"></span></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

export default function DispatchMap({
  batches,
  selectedBatchId,
  onSelectBatch,
  userLocation,
  onLocateUser,
  locating,
  locationError,
  onDismissLocationError,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef(new Map());
  const userMarkerRef = useRef(null);
  const hasAutoFitRef = useRef(false);
  const onSelectBatchRef = useRef(onSelectBatch);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    onSelectBatchRef.current = onSelectBatch;
  }, [onSelectBatch]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) {
      return undefined;
    }

    const markers = markersRef.current;
    const map = L.map(el, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: true,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    mapRef.current = map;
    setMapReady(true);

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(el);

    const rafId = requestAnimationFrame(() => {
      map.invalidateSize();
    });

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      markers.clear();
      userMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Sync batch markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) {
      return;
    }

    const validBatches = batches.filter(hasValidCoords);
    const validIds = new Set(validBatches.map((b) => b.batchId));

    // Remove stale markers
    for (const [id, marker] of markersRef.current.entries()) {
      if (!validIds.has(id)) {
        marker.remove();
        markersRef.current.delete(id);
      }
    }

    // Add or update markers
    for (const batch of validBatches) {
      const isSelected = batch.batchId === selectedBatchId;
      const icon = createBatchDivIcon(batch, isSelected);
      const tooltipText = `${batch.venueName} (${batch.status})`;
      const existing = markersRef.current.get(batch.batchId);

      if (existing) {
        existing.setLatLng([batch.lat, batch.lng]);
        existing.setIcon(icon);
        existing.setZIndexOffset(isSelected ? 600 : 0);
        existing.setTooltipContent(tooltipText);
      } else {
        const marker = L.marker([batch.lat, batch.lng], {
          icon,
          zIndexOffset: isSelected ? 600 : 0,
        })
          .addTo(map)
          .bindTooltip(tooltipText, { direction: "top", offset: [0, -24] });

        marker.on("click", () => {
          onSelectBatchRef.current?.(batch.batchId, { fromMap: true });
        });
        markersRef.current.set(batch.batchId, marker);
      }
    }

    if (!hasAutoFitRef.current && validBatches.length > 0) {
      hasAutoFitRef.current = true;
      if (validBatches.length === 1) {
        map.setView([validBatches[0].lat, validBatches[0].lng], 13);
      } else {
        const bounds = L.latLngBounds(validBatches.map((b) => [b.lat, b.lng]));
        map.fitBounds(bounds, { padding: [44, 44], maxZoom: 13 });
      }
    }
  }, [batches, selectedBatchId, mapReady]);

  // Pan to selected batch
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !selectedBatchId) {
      return;
    }
    const target = batches.find((b) => b.batchId === selectedBatchId);
    if (target && hasValidCoords(target)) {
      map.flyTo([target.lat, target.lng], Math.max(map.getZoom(), 13), {
        duration: 0.45,
      });
    }
  }, [selectedBatchId, batches, mapReady]);

  // Sync user location dot
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) {
      return;
    }
    if (!userLocation) {
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      return;
    }

    if (userMarkerRef.current) {
      userMarkerRef.current.setLatLng([userLocation.lat, userLocation.lng]);
    } else {
      userMarkerRef.current = L.marker([userLocation.lat, userLocation.lng], {
        icon: createUserLocationIcon(),
        zIndexOffset: 700,
      })
        .addTo(map)
        .bindTooltip("Your location", { direction: "top", offset: [0, -10] });
    }
    map.flyTo([userLocation.lat, userLocation.lng], 12, { duration: 0.5 });
  }, [userLocation, mapReady]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const points = batches
      .filter(hasValidCoords)
      .map((b) => [b.lat, b.lng]);
    if (userLocation) {
      points.push([userLocation.lat, userLocation.lng]);
    }
    if (points.length === 0) {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
      return;
    }
    if (points.length === 1) {
      map.flyTo(points[0], 13, { duration: 0.4 });
      return;
    }
    map.fitBounds(L.latLngBounds(points), { padding: [44, 44], maxZoom: 13 });
  };

  return (
    <div className="map-shell">
      <div className="map-toolbar">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={handleFitAll}
          title="Fit all visible pickup pins"
        >
          Fit All
        </button>
        <button
          type="button"
          className="btn btn-royal btn-sm"
          onClick={onLocateUser}
          disabled={locating}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="3" fill="currentColor" />
            <path
              d="M12 2v3m0 14v3M2 12h3m14 0h3"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          {locating ? "Locating..." : userLocation ? "Update Location" : "Locate Me"}
        </button>
      </div>

      {locationError && (
        <div className="map-error" role="alert">
          <span>{locationError}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onDismissLocationError}
            aria-label="Dismiss location error"
          >
            Dismiss
          </button>
        </div>
      )}

      <div ref={containerRef} className="map-canvas" aria-label="Live pickup dispatch map" />

      <div className="map-legend" aria-label="Map marker legend">
        <span className="map-legend__item">
          <span className="map-legend__swatch map-legend__swatch--OPEN" />
          Open / Partial
        </span>
        <span className="map-legend__item">
          <span className="map-legend__swatch map-legend__swatch--CLAIMED" />
          Claimed
        </span>
        <span className="map-legend__item">
          <span className="map-legend__swatch map-legend__swatch--CHECKED_IN" />
          Checked In
        </span>
        <span className="map-legend__item">
          <span className="map-legend__swatch map-legend__swatch--DELIVERED" />
          Delivered
        </span>
        <span className="map-legend__item">
          <span className="map-legend__swatch map-legend__swatch--EXPIRED" />
          Expired
        </span>
      </div>
    </div>
  );
}
