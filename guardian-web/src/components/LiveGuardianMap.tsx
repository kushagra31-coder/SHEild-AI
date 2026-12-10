import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Clock, ExternalLink, MapPin, Navigation, Radio, WifiOff } from "lucide-react";

declare global {
  interface Window {
    google?: any;
  }
}

export interface LiveMapPoint {
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
  recorded_at?: string | null;
  server_received_at?: string | null;
}

export interface LiveGuardianMapProps {
  ownerName?: string | null;
  mode: "off" | "normal" | "emergency";
  isSharing: boolean;
  point: LiveMapPoint | null;
  loading?: boolean;
  permissionDenied?: boolean;
  isOffline?: boolean;
  realtimeConnected?: boolean;
  errorMessage?: string | null;
  height?: number;
}

const LIVE_THRESHOLD_SECONDS = 45;
let mapsScriptPromise: Promise<void> | null = null;

function loadGoogleMapsScript(apiKey: string): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Window unavailable"));
  if (window.google?.maps?.Map) return Promise.resolve();
  if (mapsScriptPromise) return mapsScriptPromise;

  mapsScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-sheild-gmaps="true"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Failed to load Google Maps JS API")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.dataset.sheildGmaps = "true";
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Google Maps JS API"));
    document.head.appendChild(script);
  });

  return mapsScriptPromise;
}

export function formatFreshnessStatus(
  point: LiveMapPoint | null,
  isSharing: boolean,
  nowMs: number = Date.now()
): { isLive: boolean; label: string; ageText: string } {
  const ts = point?.server_received_at || point?.recorded_at;
  if (!ts) {
    return {
      isLive: false,
      label: "No location recorded yet",
      ageText: "No timestamp",
    };
  }

  const parsedMs = Date.parse(ts);
  if (Number.isNaN(parsedMs)) {
    return {
      isLive: false,
      label: "Last known location",
      ageText: "Unknown time",
    };
  }

  const diffSeconds = Math.max(0, Math.floor((nowMs - parsedMs) / 1000));
  if (isSharing && diffSeconds <= LIVE_THRESHOLD_SECONDS) {
    return {
      isLive: true,
      label: "Live",
      ageText: diffSeconds < 5 ? "Just now" : `${diffSeconds}s ago`,
    };
  }

  const minutes = Math.max(1, Math.round(diffSeconds / 60));
  const agePhrase =
    minutes < 60
      ? `${minutes} minute${minutes === 1 ? "" : "s"} ago`
      : `${Math.floor(minutes / 60)} hour${Math.floor(minutes / 60) === 1 ? "" : "s"} ago`;

  return {
    isLive: false,
    label: `Last known location (${agePhrase})`,
    ageText: agePhrase,
  };
}

export const LiveGuardianMap: React.FC<LiveGuardianMapProps> = ({
  ownerName,
  mode,
  isSharing,
  point,
  loading = false,
  permissionDenied = false,
  isOffline = false,
  realtimeConnected = false,
  errorMessage = null,
  height = 360,
}) => {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_JS_API_KEY as string | undefined)?.trim() || "";
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const circleRef = useRef<any>(null);

  const [mapReady, setMapReady] = useState(false);
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [tickNow, setTickNow] = useState(() => Date.now());

  // Tick every 5s so relative "X minutes ago" freshness label stays accurate.
  useEffect(() => {
    const id = setInterval(() => setTickNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const hasCoords = Boolean(point && typeof point.latitude === "number" && typeof point.longitude === "number");
  const freshness = useMemo(() => formatFreshnessStatus(point, isSharing, tickNow), [point, isSharing, tickNow]);

  // Load Google Maps JS API only when we actually have coordinates to display (saves map loads).
  useEffect(() => {
    if (!hasCoords || !apiKey) return;
    let cancelled = false;

    loadGoogleMapsScript(apiKey)
      .then(() => {
        if (!cancelled) {
          setMapLoadError(null);
          setMapReady(true);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setMapLoadError(err?.message || "Unable to load Google Maps.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hasCoords, apiKey]);

  // Create the Map instance ONCE, then reuse & move Marker + Circle on updates.
  useEffect(() => {
    if (!mapReady || !hasCoords || !point || !mapContainerRef.current || !window.google?.maps) return;
    const gmaps = window.google.maps;
    const position = { lat: point.latitude, lng: point.longitude };
    const accuracyRadius = Math.max(10, Number(point.accuracy_m ?? 15));
    const strokeColor = mode === "emergency" ? "#ef4444" : "#10b981";

    if (!mapInstanceRef.current) {
      mapInstanceRef.current = new gmaps.Map(mapContainerRef.current, {
        center: position,
        zoom: 16,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
      });

      markerRef.current = new gmaps.Marker({
        position,
        map: mapInstanceRef.current,
        title: ownerName ? `${ownerName} location` : "Protected user location",
      });

      circleRef.current = new gmaps.Circle({
        map: mapInstanceRef.current,
        center: position,
        radius: accuracyRadius,
        strokeColor,
        strokeOpacity: 0.8,
        strokeWeight: 1.5,
        fillColor: strokeColor,
        fillOpacity: 0.18,
      });
      return;
    }

    // Move existing marker and circle without recreating the map.
    markerRef.current?.setPosition(position);
    circleRef.current?.setCenter(position);
    circleRef.current?.setRadius(accuracyRadius);
    circleRef.current?.setOptions({ strokeColor, fillColor: strokeColor });
    mapInstanceRef.current.panTo(position);
  }, [mapReady, hasCoords, point?.latitude, point?.longitude, point?.accuracy_m, mode, ownerName]);

  // Clean up map refs on unmount
  useEffect(() => {
    return () => {
      markerRef.current = null;
      circleRef.current = null;
      mapInstanceRef.current = null;
    };
  }, []);

  if (permissionDenied) {
    return (
      <div style={cardStyle}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", color: "var(--color-danger)", fontWeight: 700 }}>
          <AlertTriangle style={{ width: "20px", height: "20px" }} />
          <span>Authorization Required</span>
        </div>
        <p style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>
          You are not authorized to view this user's location or your session expired. Sign in as an accepted guardian.
        </p>
      </div>
    );
  }

  if (loading && !hasCoords) {
    return (
      <div style={cardStyle}>
        <div style={{ color: "var(--color-text-muted)", fontSize: "14px" }}>Loading live location feed...</div>
      </div>
    );
  }

  const directionsUrl =
    hasCoords && point
      ? `https://www.google.com/maps/dir/?api=1&destination=${point.latitude},${point.longitude}`
      : null;

  const statusBadgeColor =
    mode === "emergency"
      ? "var(--color-danger)"
      : isSharing
      ? "var(--color-success)"
      : "var(--color-text-muted)";

  const statusText =
    mode === "emergency"
      ? "EMERGENCY SOS SHARING"
      : mode === "normal" && isSharing
      ? "NORMAL GUARDIAN SHARING"
      : "SHARING STOPPED / IDLE";

  const formattedAbsoluteTime =
    point?.server_received_at || point?.recorded_at
      ? new Date((point.server_received_at || point.recorded_at) as string).toLocaleString()
      : "—";

  return (
    <div style={cardStyle}>
      {/* Top Status & Freshness Bar */}
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <span style={{
            padding: "4px 10px",
            borderRadius: "var(--radius-full)",
            fontSize: "11px",
            fontWeight: 700,
            backgroundColor: mode === "emergency" ? "var(--color-danger)" : isSharing ? "var(--color-success-container)" : "var(--color-surface)",
            color: mode === "emergency" ? "#ffffff" : statusBadgeColor,
            border: `1px solid ${statusBadgeColor}`,
          }}>
            {statusText}
          </span>

          {hasCoords && (
            <span style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "4px 10px",
              borderRadius: "var(--radius-full)",
              fontSize: "12px",
              fontWeight: 700,
              backgroundColor: freshness.isLive ? "var(--color-success-container)" : "var(--color-warning-container)",
              color: freshness.isLive ? "var(--color-success)" : "var(--color-warning)",
            }}>
              <Radio style={{ width: "13px", height: "13px" }} />
              {freshness.label}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", color: "var(--color-text-muted)" }}>
          {isOffline ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", color: "var(--color-danger)" }}>
              <WifiOff style={{ width: "14px", height: "14px" }} />
              Offline — showing last received fix
            </span>
          ) : (
            <span>{realtimeConnected ? "Realtime connected" : "Auto-sync polling (4s)"}</span>
          )}
        </div>
      </div>

      {errorMessage && (
        <div style={{ padding: "10px 12px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--color-danger-container)", color: "var(--color-danger)", fontSize: "13px" }}>
          {errorMessage}
        </div>
      )}

      {!hasCoords ? (
        <div style={{ padding: "28px 16px", textAlign: "center", borderRadius: "var(--radius-md)", border: "1px dashed var(--color-border)", color: "var(--color-text-muted)" }}>
          <MapPin style={{ width: "26px", height: "26px", margin: "0 auto 8px", opacity: 0.7 }} />
          <div style={{ fontWeight: 600, color: "var(--color-text-secondary)" }}>No location received yet</div>
          <div style={{ fontSize: "13px", marginTop: "4px" }}>
            Waiting for {ownerName || "linked user"} to trigger SOS or turn on guardian location sharing.
          </div>
        </div>
      ) : (
        <>
          {/* Google Map Canvas (or graceful fallback if VITE_GOOGLE_MAPS_JS_API_KEY not configured) */}
          {!apiKey || mapLoadError ? (
            <div style={{
              padding: "20px",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--color-border)",
              backgroundColor: "var(--color-surface)",
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}>
              <div style={{ fontWeight: 700, fontSize: "14px", color: "var(--color-primary)" }}>
                {mapLoadError || "Google Maps JS API key not configured (VITE_GOOGLE_MAPS_JS_API_KEY)"}
              </div>
              <div style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>
                Showing live coordinates directly. Add <code>VITE_GOOGLE_MAPS_JS_API_KEY</code> in{" "}
                <code>guardian-web/.env.local</code> to render the interactive map canvas.
              </div>
            </div>
          ) : (
            <div
              ref={mapContainerRef}
              style={{
                width: "100%",
                height: `${height}px`,
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--color-border)",
                overflow: "hidden",
              }}
            />
          )}

          {/* Metadata & Get Directions Bar */}
          <div style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            paddingTop: "4px",
          }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px", color: "var(--color-text-secondary)" }}>
              <div style={{ fontWeight: 700, color: "var(--color-text-primary)" }}>
                Coordinates: {point!.latitude.toFixed(6)}, {point!.longitude.toFixed(6)}
                {typeof point?.accuracy_m === "number" ? ` • Accuracy: ±${Math.round(point.accuracy_m)}m` : ""}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "var(--color-text-muted)" }}>
                <Clock style={{ width: "13px", height: "13px" }} />
                <span>
                  Last update: {freshness.ageText} ({formattedAbsoluteTime})
                </span>
              </div>
            </div>

            {directionsUrl && (
              <a
                href={directionsUrl}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "10px 16px",
                  borderRadius: "var(--radius-sm)",
                  backgroundColor: "var(--color-primary)",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: "13px",
                  textDecoration: "none",
                }}
              >
                <Navigation style={{ width: "15px", height: "15px" }} />
                <span>Get directions</span>
                <ExternalLink style={{ width: "13px", height: "13px" }} />
              </a>
            )}
          </div>
        </>
      )}
    </div>
  );
};

const cardStyle: React.CSSProperties = {
  backgroundColor: "var(--color-surface-variant)",
  borderRadius: "var(--radius-md)",
  padding: "18px",
  border: "1px solid var(--color-border)",
  display: "flex",
  flexDirection: "column",
  gap: "14px",
};
