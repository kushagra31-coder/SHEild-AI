import React, { useRef, useMemo, useEffect } from "react";
import { View, StyleSheet, Platform, Text, TouchableOpacity } from "react-native";
import MapView, { Circle, Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";
import { CrowdZone, SafetyHazardReport } from "../services/safety-radar";

interface SafetyMapProps {
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number;
  crowdZones?: CrowdZone[];
  hazards?: SafetyHazardReport[];
  showRoute?: boolean;
  routeType?: "SAFEST" | "FASTEST";
  isSosActive?: boolean;
  isNormalSharing?: boolean;
  sharingOffMessage?: string;
  height?: number;
  onOpenMapManager?: () => void;
}

export const SafetyMap: React.FC<SafetyMapProps> = ({
  latitude,
  longitude,
  accuracy = 12,
  crowdZones = [],
  hazards = [],
  showRoute = false,
  routeType = "SAFEST",
  isSosActive = false,
  isNormalSharing = false,
  sharingOffMessage,
  height = 280,
  onOpenMapManager,
}) => {
  const mapRef = useRef<MapView | null>(null);
  const hasCoords = typeof latitude === "number" && typeof longitude === "number";

  const region = useMemo(() => {
    return {
      latitude: hasCoords ? (latitude as number) : 28.6139,
      longitude: hasCoords ? (longitude as number) : 77.209,
      latitudeDelta: 0.008,
      longitudeDelta: 0.008,
    };
  }, [latitude, longitude, hasCoords]);

  useEffect(() => {
    if (Platform.OS !== "web" && hasCoords && mapRef.current) {
      mapRef.current.animateToRegion(
        {
          latitude: latitude as number,
          longitude: longitude as number,
          latitudeDelta: 0.008,
          longitudeDelta: 0.008,
        },
        450
      );
    }
  }, [latitude, longitude, hasCoords]);

  const routeCoordinates = useMemo(() => {
    const lat = hasCoords ? (latitude as number) : 28.6139;
    const lon = hasCoords ? (longitude as number) : 77.209;
    const isSafe = routeType === "SAFEST";
    return isSafe
      ? [
          { latitude: lat, longitude: lon },
          { latitude: lat + 0.003, longitude: lon + 0.002 },
          { latitude: lat + 0.007, longitude: lon + 0.005 },
          { latitude: lat + 0.011, longitude: lon + 0.008 },
        ]
      : [
          { latitude: lat, longitude: lon },
          { latitude: lat + 0.004, longitude: lon + 0.001 },
          { latitude: lat + 0.008, longitude: lon + 0.003 },
          { latitude: lat + 0.011, longitude: lon + 0.008 },
        ];
  }, [latitude, longitude, hasCoords, routeType]);

  if (!hasCoords && sharingOffMessage) {
    return (
      <View style={[styles.container, { height }]}>
        <View style={styles.webFallbackContainer}>
          <Text style={styles.webFallbackTitle}>🛡️ Location Sharing is Off</Text>
          <Text style={styles.webFallbackSub}>{sharingOffMessage}</Text>
        </View>
      </View>
    );
  }

  if (Platform.OS === "web") {
    return (
      <View style={[styles.container, { height }]}>
        <View style={styles.webFallbackContainer}>
          <Text style={styles.webFallbackTitle}>🗺️ Google Maps Live Radar (Android Native)</Text>
          <Text style={styles.webFallbackSub}>
            react-native-maps (PROVIDER_GOOGLE) renders on Android development builds.
          </Text>
          <View style={styles.webCoordsBadge}>
            <Text style={styles.webCoordsText}>
              {hasCoords
                ? `GPS: ${latitude?.toFixed(5)}, ${longitude?.toFixed(5)} (±${Math.round(accuracy)}m)`
                : "GPS: Awaiting active sharing or SOS"}
            </Text>
          </View>
        </View>
        <View style={styles.badgeOverlay}>
          <Text style={[styles.badgeText, isSosActive && styles.badgeTextSos]}>
            {isSosActive ? "🚨 SOS LIVE" : isNormalSharing ? "🟢 SHARING LIVE" : "⏸️ STANDBY"}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { height }]}>
      <MapView
        ref={mapRef}
        style={styles.map}
        provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
        initialRegion={region}
        showsCompass={true}
        toolbarEnabled={false}
      >
        {crowdZones.map((zone) => {
          const color =
            zone.densityLevel === "HIGH"
              ? "rgba(16, 185, 129, 0.22)"
              : zone.densityLevel === "MODERATE"
              ? "rgba(245, 158, 11, 0.22)"
              : "rgba(239, 68, 68, 0.22)";
          const stroke =
            zone.densityLevel === "HIGH"
              ? "#10b981"
              : zone.densityLevel === "MODERATE"
              ? "#f59e0b"
              : "#ef4444";
          return (
            <Circle
              key={zone.id}
              center={{ latitude: zone.latitude, longitude: zone.longitude }}
              radius={140}
              fillColor={color}
              strokeColor={stroke}
              strokeWidth={1.5}
            />
          );
        })}

        {showRoute && (
          <Polyline
            coordinates={routeCoordinates}
            strokeColor={routeType === "SAFEST" ? "#34d399" : "#f59e0b"}
            strokeWidth={4}
          />
        )}

        {hazards.map((h) => (
          <Marker
            key={h.id}
            coordinate={{ latitude: h.latitude, longitude: h.longitude }}
            title={h.type}
            description={h.description}
            pinColor={h.type === "POLICE_BOOTH" ? "#38bdf8" : "#f59e0b"}
          />
        ))}

        {hasCoords && (
          <>
            <Circle
              center={{ latitude: latitude as number, longitude: longitude as number }}
              radius={Math.max(accuracy || 12, 10)}
              fillColor={isSosActive ? "rgba(239, 68, 68, 0.20)" : "rgba(56, 189, 248, 0.20)"}
              strokeColor={isSosActive ? "#ef4444" : "#38bdf8"}
              strokeWidth={1.5}
            />
            <Marker
              coordinate={{ latitude: latitude as number, longitude: longitude as number }}
              title={isSosActive ? "SOS Active Position" : "Your Live Position"}
              description={`Accuracy ±${Math.round(accuracy)}m`}
              pinColor={isSosActive ? "#ef4444" : "#10b981"}
            />
          </>
        )}
      </MapView>

      <View style={styles.badgeOverlay}>
        <TouchableOpacity activeOpacity={0.8} onPress={onOpenMapManager}>
          <Text style={[styles.badgeText, isSosActive && styles.badgeTextSos]}>
            {isSosActive
              ? "🚨 SOS EMERGENCY ACTIVE"
              : isNormalSharing
              ? "🟢 GUARDIAN SHARING LIVE"
              : "🗺️ GOOGLE MAPS READY"}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: "100%",
    borderRadius: 20,
    overflow: "hidden",
    borderWidth: 1.5,
    borderColor: "#1e3a8a",
    backgroundColor: "#080d1a",
    position: "relative",
  },
  map: {
    flex: 1,
  },
  badgeOverlay: {
    position: "absolute",
    top: 10,
    left: 10,
    backgroundColor: "rgba(13, 21, 39, 0.92)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#38bdf8",
    zIndex: 10,
  },
  badgeText: {
    color: "#38bdf8",
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
  badgeTextSos: {
    color: "#ef4444",
  },
  webFallbackContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    backgroundColor: "#091124",
  },
  webFallbackTitle: {
    color: "#ec4899",
    fontWeight: "800",
    fontSize: 15,
    marginBottom: 6,
    textAlign: "center",
  },
  webFallbackSub: {
    color: "#94a3b8",
    fontSize: 12,
    textAlign: "center",
    marginBottom: 10,
  },
  webCoordsBadge: {
    backgroundColor: "#0d1b38",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#1e3a8a",
    marginBottom: 8,
  },
  webCoordsText: {
    color: "#38bdf8",
    fontSize: 11,
    fontWeight: "700",
  },
});
