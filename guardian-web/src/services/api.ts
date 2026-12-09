import { supabase } from "./supabase";

const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ||
  "http://localhost:8000/api/v1";

export interface IncidentLocationData {
  id?: string;
  incident_id?: string;
  latitude: number;
  longitude: number;
  accuracy_m?: number | null;
  captured_at?: string;
}

export interface Incident {
  id: string;
  owner_id: string;
  user_name?: string;
  phone_number?: string | null;
  client_event_id: string;
  trigger: "manual" | "shake" | "voice_keyword" | "missed_check_in" | "other";
  status: "draft_local" | "pending_upload" | "active" | "acknowledged" | "resolved" | "expired";
  alert_status: "queued" | "provider_accepted" | "provider_failed" | "guardian_acknowledged";
  share_location?: boolean;
  started_at: string;
  acknowledged_at?: string;
  resolved_at?: string | null;
  location?: IncidentLocationData | null;
  latest_location?: IncidentLocationData | null;
  acknowledgements?: Array<{
    id?: string;
    guardian_id: string;
    guardian_name?: string;
    note?: string | null;
    acknowledged_at: string;
  }>;
}

export interface LiveLocationState {
  user_id: string;
  incident_id?: string | null;
  mode: "off" | "normal" | "emergency";
  is_sharing: boolean;
  latitude?: number | null;
  longitude?: number | null;
  accuracy_m?: number | null;
  recorded_at?: string | null;
  server_received_at: string;
  updated_at: string;
}

export interface LinkedUserLiveLocation {
  owner_id: string;
  display_name?: string | null;
  phone_number?: string | null;
  active_incident_id?: string | null;
  active_incident_status?: string | null;
  active_incident_trigger?: string | null;
  active_incident_started_at?: string | null;
  location?: LiveLocationState | null;
}

export interface Journey {
  id: string;
  owner_id: string;
  destination_label: string;
  eta_at: string;
  grace_seconds: number;
  status: "active" | "in_progress" | "completed" | "missed_check_in" | "cancelled";
  created_at: string;
}

export interface Guardian {
  id: string;
  owner_id?: string;
  guardian_id: string;
  guardian_name?: string;
  guardian_email?: string;
  display_name?: string;
  priority: number;
  status?: string;
  consented_at?: string;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function healthCheck(): Promise<{ status: string }> {
  try {
    const res = await fetch(`${API_BASE_URL}/health/live`);
    if (!res.ok) return { status: "offline" };
    return await res.json();
  } catch {
    return { status: "offline" };
  }
}

export async function fetchIncidents(): Promise<{
  items: Incident[];
  authError?: boolean;
  networkError?: boolean;
}> {
  try {
    const headers = await getAuthHeaders();
    if (!headers.Authorization) return { items: [], authError: true };
    const res = await fetch(`${API_BASE_URL}/incidents`, { headers });
    if (res.status === 401 || res.status === 403) return { items: [], authError: true };
    if (!res.ok) return { items: [], networkError: true };
    const data = await res.json();
    const rawItems: Incident[] = Array.isArray(data) ? data : data?.items || [];
    return {
      items: rawItems.map((item) => ({
        ...item,
        location: item.location ?? item.latest_location ?? null,
      })),
    };
  } catch {
    return { items: [], networkError: true };
  }
}

export async function fetchIncidentDetail(id: string): Promise<{
  incident: Incident | null;
  authError?: boolean;
  networkError?: boolean;
}> {
  try {
    const headers = await getAuthHeaders();
    if (!headers.Authorization) return { incident: null, authError: true };
    const res = await fetch(`${API_BASE_URL}/incidents/${id}`, { headers });
    if (res.status === 401 || res.status === 403) return { incident: null, authError: true };
    if (!res.ok) return { incident: null };
    const data: Incident = await res.json();
    return {
      incident: {
        ...data,
        location: data.location ?? data.latest_location ?? null,
      },
    };
  } catch {
    return { incident: null, networkError: true };
  }
}

export async function fetchLinkedLiveLocations(): Promise<{
  items: LinkedUserLiveLocation[];
  authError?: boolean;
  networkError?: boolean;
}> {
  try {
    const headers = await getAuthHeaders();
    if (!headers.Authorization) return { items: [], authError: true };
    const res = await fetch(`${API_BASE_URL}/locations/live/linked`, { headers });
    if (res.status === 401 || res.status === 403) return { items: [], authError: true };
    if (!res.ok) return { items: [], networkError: true };
    const data = await res.json();
    return { items: Array.isArray(data?.items) ? data.items : [] };
  } catch {
    return { items: [], networkError: true };
  }
}

export async function acknowledgeIncident(id: string, note?: string): Promise<boolean> {
  try {
    const headers = await getAuthHeaders();
    if (!headers.Authorization) return false;
    const res = await fetch(`${API_BASE_URL}/incidents/${id}/acknowledge`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify({ note: note || null }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchJourneys(): Promise<Journey[]> {
  try {
    const headers = await getAuthHeaders();
    if (!headers.Authorization) return [];
    const res = await fetch(`${API_BASE_URL}/journeys`, { headers });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : data?.items || [];
  } catch {
    return [];
  }
}

export async function fetchGuardians(): Promise<Guardian[]> {
  try {
    const headers = await getAuthHeaders();
    if (!headers.Authorization) return [];
    const res = await fetch(`${API_BASE_URL}/guardians/relationships`, { headers });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : data?.items || [];
  } catch {
    return [];
  }
}

export async function acceptGuardianInvite(token: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const headers = await getAuthHeaders();
    if (!headers.Authorization) return { ok: false, error: "Sign in required." };
    const res = await fetch(`${API_BASE_URL}/guardians/accept`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify({ token }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return { ok: false, error: body?.detail || "Could not accept invite." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Network error accepting invite." };
  }
}
