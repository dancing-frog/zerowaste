import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { hasValidCoords, roundCoord } from "../utils/geo.js";
import "./Map.css";

const DEFAULT_CENTER = [28.6139, 77.209];
const DEFAULT_ZOOM = 11;

function createPickerIcon() {
  return L.divIcon({
    className: "zw-pin-wrapper",
    html: '<div class="zw-picker-pin"></div>',
    iconSize: [30, 30],
    iconAnchor: [15, 30],
  });
}

export default function LocationPickerMap({ lat, lng, onChange }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState(null);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) {
      return undefined;
    }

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

    map.on("click", (event) => {
      const nextLat = roundCoord(event.latlng.lat);
      const nextLng = roundCoord(event.latlng.lng);
      setGeoError(null);
      onChangeRef.current?.({ lat: nextLat, lng: nextLng });
    });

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
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) {
      return;
    }

    const valid = hasValidCoords({ lat, lng });
    if (!valid) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      return;
    }

    if (markerRef.current) {
      markerRef.current.setLatLng([lat, lng]);
    } else {
      const marker = L.marker([lat, lng], {
        icon: createPickerIcon(),
        draggable: true,
      }).addTo(map);

      marker.on("dragend", () => {
        const pos = marker.getLatLng();
        onChangeRef.current?.({
          lat: roundCoord(pos.lat),
          lng: roundCoord(pos.lng),
        });
      });

      markerRef.current = marker;
    }

    map.flyTo([lat, lng], Math.max(map.getZoom(), 13), { duration: 0.4 });
  }, [lat, lng, mapReady]);

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setGeoError("Geolocation is unavailable in this browser. Click the map to drop a pin.");
      return;
    }
    setLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const nextLat = roundCoord(pos.coords.latitude);
        const nextLng = roundCoord(pos.coords.longitude);
        if (nextLat === 0 && nextLng === 0) {
          setGeoError("Received uninitialized (0, 0) coordinates. Click the map instead.");
          return;
        }
        onChange?.({ lat: nextLat, lng: nextLng });
      },
      (err) => {
        setLocating(false);
        setGeoError(
          err?.message || "Location access denied. Click anywhere on the map to set the venue pin."
        );
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const valid = hasValidCoords({ lat, lng });

  return (
    <div className="map-shell">
      <div className="map-toolbar">
        <button
          type="button"
          className="btn btn-royal btn-sm"
          onClick={handleUseMyLocation}
          disabled={locating}
        >
          {locating ? "Locating..." : "Use My Location"}
        </button>
      </div>

      {geoError && (
        <div className="map-error" role="alert">
          <span>{geoError}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setGeoError(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        ref={containerRef}
        className="map-canvas map-canvas--picker"
        aria-label="Click map to drop venue pickup pin"
      />

      <div className="picker-footer">
        <span className={valid ? "picker-coords mono" : "picker-coords--empty"}>
          {valid
            ? `Pinned: ${lat.toFixed(6)}, ${lng.toFixed(6)}`
            : "Click anywhere on the map to drop the venue pickup pin"}
        </span>
        {valid && (
          <span className="mono" style={{ color: "var(--emerald)", fontSize: "11.5px" }}>
            6-decimal precision ready
          </span>
        )}
      </div>
    </div>
  );
}
