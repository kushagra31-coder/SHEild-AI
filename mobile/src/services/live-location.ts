import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { LiveLocationUpsertPayload, upsertLiveLocationAPI } from "./api";

export const PENDING_LIVE_FIX_STORAGE_KEY = "SHEILD_PENDING_LIVE_FIX_V1";
export const LIVE_WATCH_INTERVAL_MS = 10000;
export const LIVE_WATCH_DISTANCE_M = 10;
export const LOW_ACCURACY_THRESHOLD_M = 50;

export type LocationPermissionIssue = "services_off" | "denied" | "permanently_denied";

export interface PermissionCheckResult {
  ok: boolean;
  reason?: LocationPermissionIssue;
  message?: string;
}

export interface CapturedFix {
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  recorded_at: string;
  isLastKnownFallback: boolean;
  isLowAccuracy: boolean;
}

export interface QueuedLiveFix {
  user_id: string;
  payload: LiveLocationUpsertPayload;
}

export function shouldCollectLocation(sosActive: boolean, normalSharingEnabled: boolean): boolean {
  return Boolean(sosActive || normalSharingEnabled);
}

export function pickNewerFix(
  current: QueuedLiveFix | null,
  candidate: QueuedLiveFix
): QueuedLiveFix {
  if (!current) return candidate;
  const currentMs = Date.parse(current.payload.recorded_at);
  const candidateMs = Date.parse(candidate.payload.recorded_at);
  if (Number.isNaN(currentMs) || candidateMs >= currentMs) {
    return candidate;
  }
  return current;
}

export function getBackoffMs(attempt: number): number {
  const clamped = Math.max(0, Math.min(attempt, 4));
  return Math.min(30000, 2000 * Math.pow(2, clamped));
}

export function buildLiveLocationPayload(
  fix: Pick<CapturedFix, "latitude" | "longitude" | "accuracy_m" | "recorded_at">,
  mode: "normal" | "emergency",
  incidentId?: string | null
): LiveLocationUpsertPayload {
  return {
    latitude: fix.latitude,
    longitude: fix.longitude,
    accuracy_m: fix.accuracy_m !== null && fix.accuracy_m !== undefined ? Math.max(0, fix.accuracy_m) : null,
    recorded_at: fix.recorded_at,
    mode,
    incident_id: mode === "emergency" ? (incidentId ?? null) : null,
  };
}

export async function ensureForegroundLocationReady(): Promise<PermissionCheckResult> {
  try {
    const servicesEnabled = await Location.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      return {
        ok: false,
        reason: "services_off",
        message: "Location services (GPS) are turned off. Enable Location in device settings to share your live position.",
      };
    }

    const existing = await Location.getForegroundPermissionsAsync();
    if (existing.status === "granted") {
      return { ok: true };
    }

    const requested = await Location.requestForegroundPermissionsAsync();
    if (requested.status === "granted") {
      return { ok: true };
    }

    if (requested.canAskAgain === false) {
      return {
        ok: false,
        reason: "permanently_denied",
        message: "Location permission is permanently denied. Open app settings to allow foreground location access.",
      };
    }

    return {
      ok: false,
      reason: "denied",
      message: "Foreground location permission is required for live sharing and SOS coordinates.",
    };
  } catch {
    return {
      ok: false,
      reason: "services_off",
      message: "Unable to verify device location status. Check device GPS and permissions.",
    };
  }
}

export async function fetchBestInitialPosition(timeoutMs: number = 9000): Promise<CapturedFix | null> {
  const getCurrentWithTimeout = Promise.race<Location.LocationObject | null>([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);

  try {
    const fresh = await getCurrentWithTimeout;
    if (fresh?.coords) {
      const acc = typeof fresh.coords.accuracy === "number" ? fresh.coords.accuracy : null;
      return {
        latitude: fresh.coords.latitude,
        longitude: fresh.coords.longitude,
        accuracy_m: acc,
        recorded_at: new Date(fresh.timestamp || Date.now()).toISOString(),
        isLastKnownFallback: false,
        isLowAccuracy: acc !== null && acc > LOW_ACCURACY_THRESHOLD_M,
      };
    }
  } catch {
    // Fall back to last known position below.
  }

  try {
    const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 180000 });
    if (lastKnown?.coords) {
      const acc = typeof lastKnown.coords.accuracy === "number" ? lastKnown.coords.accuracy : null;
      return {
        latitude: lastKnown.coords.latitude,
        longitude: lastKnown.coords.longitude,
        accuracy_m: acc,
        recorded_at: new Date(lastKnown.timestamp || Date.now()).toISOString(),
        isLastKnownFallback: true,
        isLowAccuracy: acc !== null && acc > LOW_ACCURACY_THRESHOLD_M,
      };
    }
  } catch {
    // No fallback available.
  }

  return null;
}

class LiveLocationController {
  private pendingFix: QueuedLiveFix | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;

  async loadPendingFix(): Promise<QueuedLiveFix | null> {
    if (this.pendingFix) return this.pendingFix;
    try {
      const raw = await AsyncStorage.getItem(PENDING_LIVE_FIX_STORAGE_KEY);
      if (raw) {
        this.pendingFix = JSON.parse(raw) as QueuedLiveFix;
      }
    } catch {
      this.pendingFix = null;
    }
    return this.pendingFix;
  }

  async queueNewestFix(item: QueuedLiveFix): Promise<void> {
    const existing = await this.loadPendingFix();
    this.pendingFix = pickNewerFix(existing, item);
    try {
      await AsyncStorage.setItem(PENDING_LIVE_FIX_STORAGE_KEY, JSON.stringify(this.pendingFix));
    } catch {
      // Keep newest fix in memory even if AsyncStorage fails.
    }
  }

  async clearPendingFix(): Promise<void> {
    this.pendingFix = null;
    this.retryAttempt = 0;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    try {
      await AsyncStorage.removeItem(PENDING_LIVE_FIX_STORAGE_KEY);
    } catch {
      // Ignore storage cleanup errors.
    }
  }

  scheduleRetry(onFlushed?: (synced: boolean) => void, isOffline?: () => boolean): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
    const delay = getBackoffMs(this.retryAttempt);
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.flushPendingFix(isOffline).then((ok) => {
        if (onFlushed) onFlushed(ok);
        if (!ok && this.pendingFix) {
          this.scheduleRetry(onFlushed, isOffline);
        }
      });
    }, delay);
  }

  async sendOrQueueFix(
    userId: string,
    payload: LiveLocationUpsertPayload,
    options: { offlineSimulated?: boolean; onQueueChanged?: (hasPending: boolean) => void } = {}
  ): Promise<{ sent: boolean; rejected: boolean }> {
    if (options.offlineSimulated) {
      await this.queueNewestFix({ user_id: userId, payload });
      options.onQueueChanged?.(true);
      return { sent: false, rejected: false };
    }

    const res = await upsertLiveLocationAPI(payload);
    if (res.ok) {
      await this.clearPendingFix();
      options.onQueueChanged?.(false);
      return { sent: true, rejected: false };
    }

    if (res.status === 403 || res.status === 400 || res.status === 422) {
      await this.clearPendingFix();
      options.onQueueChanged?.(false);
      return { sent: false, rejected: true };
    }

    await this.queueNewestFix({ user_id: userId, payload });
    options.onQueueChanged?.(true);
    return { sent: false, rejected: false };
  }

  async flushPendingFix(isOffline?: () => boolean): Promise<boolean> {
    if (isOffline?.()) return false;
    const pending = await this.loadPendingFix();
    if (!pending) return true;

    const res = await upsertLiveLocationAPI(pending.payload);
    if (res.ok) {
      await this.clearPendingFix();
      return true;
    }
    if (res.status === 403 || res.status === 400 || res.status === 422) {
      await this.clearPendingFix();
      return false;
    }
    return false;
  }
}

export const liveLocationController = new LiveLocationController();
