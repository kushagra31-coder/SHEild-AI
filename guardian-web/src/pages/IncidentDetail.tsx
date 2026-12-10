import React, { useEffect, useState } from "react";
import { fetchIncidentDetail, Incident, LinkedUserLiveLocation } from "../services/api";
import { LiveGuardianMap } from "../components/LiveGuardianMap";
import { ArrowLeft, Phone, CheckCircle2 } from "lucide-react";

interface IncidentDetailProps {
  id: string;
  linkedLocations?: LinkedUserLiveLocation[];
  isOffline?: boolean;
  realtimeConnected?: boolean;
  onBack: () => void;
  onAcknowledge: (id: string) => void;
}

export const IncidentDetail: React.FC<IncidentDetailProps> = ({
  id,
  linkedLocations = [],
  isOffline = false,
  realtimeConnected = false,
  onBack,
  onAcknowledge,
}) => {
  const [incident, setIncident] = useState<Incident | null>(null);
  const [loading, setLoading] = useState(true);
  const [permissionDenied, setPermissionDenied] = useState(false);

  const loadData = async () => {
    const res = await fetchIncidentDetail(id);
    if (res.authError) {
      setPermissionDenied(true);
    } else {
      setPermissionDenied(false);
    }
    setIncident(res.incident);
    setLoading(false);
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 4000);
    return () => clearInterval(interval);
  }, [id]);

  if (loading) {
    return <div style={{ padding: "40px", color: "var(--color-text-muted)" }}>Loading incident details...</div>;
  }

  if (permissionDenied) {
    return (
      <div style={{ padding: "40px" }}>
        <button onClick={onBack} style={{ marginBottom: "16px", color: "var(--color-primary)" }}>← Back</button>
        <div style={{ color: "var(--color-danger)" }}>Unauthorized: you are not an accepted guardian for this incident.</div>
      </div>
    );
  }

  if (!incident) {
    return (
      <div style={{ padding: "40px" }}>
        <button onClick={onBack} style={{ marginBottom: "16px", color: "var(--color-primary)" }}>← Back</button>
        <div>Incident not found.</div>
      </div>
    );
  }

  const isEmergency = incident.status === "active" || incident.status === "acknowledged";
  const linkedUser = linkedLocations.find((u) => u.owner_id === incident.owner_id);
  const liveRow = linkedUser?.location;

  const mapPoint =
    liveRow && typeof liveRow.latitude === "number" && typeof liveRow.longitude === "number"
      ? {
          latitude: liveRow.latitude,
          longitude: liveRow.longitude,
          accuracy_m: liveRow.accuracy_m,
          recorded_at: liveRow.recorded_at,
          server_received_at: liveRow.server_received_at,
        }
      : incident.location
      ? {
          latitude: incident.location.latitude,
          longitude: incident.location.longitude,
          accuracy_m: incident.location.accuracy_m,
          recorded_at: incident.location.captured_at,
          server_received_at: incident.location.captured_at,
        }
      : null;

  const phoneNumber = linkedUser?.phone_number || incident.phone_number;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      <button
        onClick={onBack}
        className="focus-ring"
        style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: "var(--color-primary)", fontWeight: 600, width: "fit-content" }}
      >
        <ArrowLeft style={{ width: "16px", height: "16px" }} />
        <span>Back to Incidents</span>
      </button>

      <div
        style={{
          backgroundColor: "var(--color-surface)",
          borderRadius: "var(--radius-lg)",
          border: `1px solid ${isEmergency ? "var(--color-danger)" : "var(--color-border)"}`,
          padding: "24px",
          display: "flex",
          flexDirection: "column",
          gap: "20px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
          <div>
            <span
              style={{
                padding: "4px 10px",
                borderRadius: "var(--radius-full)",
                fontSize: "12px",
                fontWeight: 700,
                backgroundColor: isEmergency ? "var(--color-danger)" : "var(--color-success-container)",
                color: isEmergency ? "#fff" : "var(--color-success)",
              }}
            >
              {incident.status.toUpperCase()}
            </span>
            <h2 style={{ fontSize: "24px", fontWeight: 800, marginTop: "8px" }}>
              {linkedUser?.display_name || incident.user_name || "User"} Emergency Alert
            </h2>
            <div style={{ fontSize: "14px", color: "var(--color-text-secondary)", marginTop: "4px" }}>
              Trigger method: <strong>{incident.trigger}</strong> • Client Event ID: {incident.client_event_id}
            </div>
          </div>

          {incident.status === "active" && (
            <button
              onClick={() => onAcknowledge(incident.id)}
              className="focus-ring"
              style={{
                padding: "12px 24px",
                borderRadius: "var(--radius-md)",
                backgroundColor: "var(--color-danger)",
                color: "#ffffff",
                fontSize: "15px",
                fontWeight: 700,
              }}
            >
              Acknowledge Emergency
            </button>
          )}
        </div>

        {/* Interactive Google Maps Live View */}
        <LiveGuardianMap
          ownerName={linkedUser?.display_name || incident.user_name || "User"}
          mode={isEmergency ? "emergency" : liveRow?.mode || "off"}
          isSharing={Boolean(isEmergency || liveRow?.is_sharing)}
          point={mapPoint}
          isOffline={isOffline}
          realtimeConnected={realtimeConnected}
          height={340}
        />

        {/* Direct Contact Handoff */}
        {phoneNumber && (
          <div style={{ display: "flex", gap: "12px" }}>
            <a
              href={`tel:${phoneNumber}`}
              style={{
                padding: "10px 18px",
                borderRadius: "var(--radius-md)",
                backgroundColor: "var(--color-surface-variant)",
                border: "1px solid var(--color-border)",
                color: "var(--color-text-primary)",
                fontWeight: 600,
                fontSize: "14px",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
            >
              <Phone style={{ width: "16px", height: "16px", color: "var(--color-primary)" }} />
              Call User ({phoneNumber})
            </a>
          </div>
        )}

        {/* Guardian Acknowledgement Timeline */}
        <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "16px" }}>
          <h4 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "12px" }}>
            Guardian Acknowledgements Log
          </h4>
          {incident.acknowledgements && incident.acknowledgements.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {incident.acknowledgements.map((ack, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: "10px",
                    borderRadius: "8px",
                    backgroundColor: "var(--color-success-container)",
                    color: "var(--color-success)",
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    fontSize: "13px",
                  }}
                >
                  <CheckCircle2 style={{ width: "18px", height: "18px" }} />
                  <div>
                    <strong>{ack.guardian_name || `Guardian ${ack.guardian_id.slice(0, 8)}`}</strong> acknowledged at{" "}
                    {new Date(ack.acknowledged_at).toLocaleTimeString()}
                    {ack.note && <div style={{ opacity: 0.8 }}>Note: {ack.note}</div>}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: "13px", color: "var(--color-text-muted)" }}>
              No guardian response recorded yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
