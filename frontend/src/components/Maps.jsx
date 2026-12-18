import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import {
  BATCH_STATUS,
  hasValidCoords,
  requestCurrentLocation,
  roundCoord,
} from "../utils/core.js";

const DEFAULT_CENTER = [28.6139, 77.209];
const DEFAULT_ZOOM = 11;
const FOCUS_ZOOM = 13;
const FIT_OPTS = { padding: [44, 44], maxZoom: FOCUS_ZOOM };
const FLY_OPTS = { duration: 0.45 };
const MAP_LEGEND = [
  ["OPEN", "Open / Partial"],
  ["CLAIMED", "Claimed"],
  ["CHECKED_IN", "Checked In"],
  ["DELIVERED", "Delivered"],
  ["EXPIRED", "Expired"],
];

function createOsmMap(el) {
  const map = L.map(el, { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, zoomControl: true });
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  const ro = new ResizeObserver(() => map.invalidateSize());
  ro.observe(el);
  const raf = requestAnimationFrame(() => map.invalidateSize());
  return {
    map,
    destroy: () => { cancelAnimationFrame(raf); ro.disconnect(); map.remove(); },
  };
}

function batchPinIcon(batch, isSelected) {
  const s = batch.status || BATCH_STATUS.OPEN;
  const label = s === BATCH_STATUS.OPEN || s === BATCH_STATUS.PARTIALLY_CLAIMED ? String(batch.traysAvailable ?? batch.traysTotal ?? "") : "";
  return L.divIcon({
    className: "zw-pin-wrapper",
    html: `<div class="zw-pin zw-pin--${s}${isSelected ? " zw-pin--selected" : ""}"><span class="zw-pin__inner">${label}</span></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    tooltipAnchor: [0, -28],
  });
}

export function DispatchMap({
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
  const autoFitRef = useRef(false);
  const onSelectRef = useRef(onSelectBatch);
  const [ready, setReady] = useState(false);

  useEffect(() => { onSelectRef.current = onSelectBatch; }, [onSelectBatch]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return undefined;
    const markers = markersRef.current;
    const { map, destroy } = createOsmMap(el);
    mapRef.current = map;
    setReady(true);
    return () => { markers.clear(); userMarkerRef.current = null; destroy(); mapRef.current = null; setReady(false); };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const valid = batches.filter(hasValidCoords);
    const ids = new Set(valid.map((b) => b.batchId));

    for (const [id, marker] of markersRef.current.entries()) {
      if (!ids.has(id)) { marker.remove(); markersRef.current.delete(id); }
    }

    for (const b of valid) {
      const sel = b.batchId === selectedBatchId;
      const icon = batchPinIcon(b, sel);
      const tip = `${b.venueName} (${b.status})`;
      const existing = markersRef.current.get(b.batchId);
      if (existing) {
        existing.setLatLng([b.lat, b.lng]).setIcon(icon).setZIndexOffset(sel ? 600 : 0).setTooltipContent(tip);
      } else {
        const m = L.marker([b.lat, b.lng], { icon, zIndexOffset: sel ? 600 : 0 })
          .addTo(map)
          .bindTooltip(tip, { direction: "top", offset: [0, -24] });
        m.on("click", () => onSelectRef.current?.(b.batchId, { fromMap: true }));
        markersRef.current.set(b.batchId, m);
      }
    }

    if (!autoFitRef.current && valid.length) {
      autoFitRef.current = true;
      if (valid.length === 1) map.setView([valid[0].lat, valid[0].lng], FOCUS_ZOOM);
      else map.fitBounds(L.latLngBounds(valid.map((b) => [b.lat, b.lng])), FIT_OPTS);
    }
  }, [batches, selectedBatchId, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !selectedBatchId) return;
    const target = batches.find((b) => b.batchId === selectedBatchId);
    if (target && hasValidCoords(target)) map.flyTo([target.lat, target.lng], Math.max(map.getZoom(), FOCUS_ZOOM), FLY_OPTS);
  }, [selectedBatchId, batches, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!userLocation) { userMarkerRef.current?.remove(); userMarkerRef.current = null; return; }
    if (userMarkerRef.current) {
      userMarkerRef.current.setLatLng([userLocation.lat, userLocation.lng]);
    } else {
      userMarkerRef.current = L.marker([userLocation.lat, userLocation.lng], {
        icon: L.divIcon({
          className: "zw-user-wrapper",
          html: '<div class="zw-user-dot"><span class="zw-user-dot__pulse"></span><span class="zw-user-dot__core"></span></div>',
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
        zIndexOffset: 700,
      })
        .addTo(map)
        .bindTooltip("Your location", { direction: "top", offset: [0, -10] });
    }
    map.flyTo([userLocation.lat, userLocation.lng], 12, FLY_OPTS);
  }, [userLocation, ready]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const pts = batches.filter(hasValidCoords).map((b) => [b.lat, b.lng]);
    if (userLocation) pts.push([userLocation.lat, userLocation.lng]);
    if (!pts.length) map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    else if (pts.length === 1) map.flyTo(pts[0], FOCUS_ZOOM, FLY_OPTS);
    else map.fitBounds(L.latLngBounds(pts), FIT_OPTS);
  };

  return (
    <div className="map-shell">
      <div className="map-toolbar">
        <button type="button" className="btn btn-secondary btn-sm" onClick={handleFitAll} title="Fit all visible pickup pins">
          Fit All
        </button>
        <button type="button" className="btn btn-royal btn-sm" onClick={onLocateUser} disabled={locating}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="3" fill="currentColor" />
            <path d="M12 2v3m0 14v3M2 12h3m14 0h3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          {locating ? "Locating..." : userLocation ? "Update Location" : "Locate Me"}
        </button>
      </div>
      {locationError && (
        <div className="map-error" role="alert">
          <span>{locationError}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismissLocationError} aria-label="Dismiss location error">
            Dismiss
          </button>
        </div>
      )}
      <div ref={containerRef} className="map-canvas" aria-label="Live pickup dispatch map" />
      <div className="map-legend" aria-label="Map marker legend">
        {MAP_LEGEND.map(([key, label]) => (
          <span key={key} className="map-legend__item">
            <span className={`map-legend__swatch map-legend__swatch--${key}`} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function LocationPickerMap({ lat, lng, onChange }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const [ready, setReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState(null);

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return undefined;
    const { map, destroy } = createOsmMap(el);
    map.on("click", (e) => {
      setGeoError(null);
      onChangeRef.current?.({ lat: roundCoord(e.latlng.lat), lng: roundCoord(e.latlng.lng) });
    });
    mapRef.current = map;
    setReady(true);
    return () => { markerRef.current = null; destroy(); mapRef.current = null; setReady(false); };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!hasValidCoords({ lat, lng })) { markerRef.current?.remove(); markerRef.current = null; return; }
    if (markerRef.current) {
      markerRef.current.setLatLng([lat, lng]);
    } else {
      const m = L.marker([lat, lng], {
        icon: L.divIcon({ className: "zw-pin-wrapper", html: '<div class="zw-picker-pin"></div>', iconSize: [30, 30], iconAnchor: [15, 30] }),
        draggable: true,
      }).addTo(map);
      m.on("dragend", () => {
        const pos = m.getLatLng();
        onChangeRef.current?.({ lat: roundCoord(pos.lat), lng: roundCoord(pos.lng) });
      });
      markerRef.current = m;
    }
    map.flyTo([lat, lng], Math.max(map.getZoom(), FOCUS_ZOOM), FLY_OPTS);
  }, [lat, lng, ready]);

  const handleUseMyLocation = async () => {
    setLocating(true);
    setGeoError(null);
    const res = await requestCurrentLocation({
      unavailableMessage: "Geolocation is unavailable in this browser. Click the map to drop a pin.",
      nullIslandMessage: "Received uninitialized (0, 0) coordinates. Click the map instead.",
      deniedFallbackMessage: "Location access denied. Click anywhere on the map to set the venue pin.",
    });
    setLocating(false);
    if (!res.ok) setGeoError(res.error);
    else onChange?.(res.coords);
  };

  const valid = hasValidCoords({ lat, lng });
  return (
    <div className="map-shell">
      <div className="map-toolbar">
        <button type="button" className="btn btn-royal btn-sm" onClick={handleUseMyLocation} disabled={locating}>
          {locating ? "Locating..." : "Use My Location"}
        </button>
      </div>
      {geoError && (
        <div className="map-error" role="alert">
          <span>{geoError}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setGeoError(null)}>Dismiss</button>
        </div>
      )}
      <div ref={containerRef} className="map-canvas map-canvas--picker" aria-label="Click map to drop venue pickup pin" />
      <div className="picker-footer">
        <span className={valid ? "picker-coords mono" : "picker-coords--empty"}>
          {valid ? `Pinned: ${lat.toFixed(6)}, ${lng.toFixed(6)}` : "Click anywhere on the map to drop the venue pickup pin"}
        </span>
        {valid && <span className="mono" style={{ color: "var(--emerald)", fontSize: "11.5px" }}>6-decimal precision ready</span>}
      </div>
    </div>
  );
}
