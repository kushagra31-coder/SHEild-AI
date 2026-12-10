# ruff: noqa: B008
import logging
import time
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.security import get_current_user
from app.db.supabase import get_supabase_client
from app.schemas.location import (
    LinkedLiveLocationsResponse,
    LiveLocationResponse,
    LiveLocationUpsertRequest,
    LiveSharingToggleRequest,
)

router = APIRouter()
logger = logging.getLogger(__name__)

MIN_LOCATION_INTERVAL_SECONDS = 1.0
_last_update_monotonic: dict[tuple[str, str], float] = {}


def reset_location_rate_limiter() -> None:
    """Clear in-memory per-user location rate limit state (for tests)."""
    _last_update_monotonic.clear()


def _enforce_rate_limit(user_id: str, mode: str) -> None:
    key = (user_id, mode)
    now_mono = time.monotonic()
    last = _last_update_monotonic.get(key)
    if last is not None and (now_mono - last) < MIN_LOCATION_INTERVAL_SECONDS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Location updates are arriving too frequently.",
        )
    _last_update_monotonic[key] = now_mono


def _first_row(data):
    if isinstance(data, list):
        return data[0] if data else None
    return data


@router.get("/live/status", response_model=LiveLocationResponse)
def get_my_live_location_status(current_user: dict = Depends(get_current_user)):
    """Return the caller's own live location sharing state under RLS."""
    user_id = current_user["sub"]
    db = get_supabase_client(token=current_user.get("_token", ""))
    rows = db.table("user_live_locations").select("*").eq("user_id", user_id).limit(1).execute().data
    if rows:
        return rows[0]
    now = datetime.now(UTC)
    return {
        "user_id": user_id,
        "incident_id": None,
        "mode": "off",
        "is_sharing": False,
        "latitude": None,
        "longitude": None,
        "accuracy_m": None,
        "recorded_at": None,
        "server_received_at": now,
        "updated_at": now,
    }


@router.post("/live/sharing", response_model=LiveLocationResponse)
def set_live_location_sharing(
    body: LiveSharingToggleRequest,
    current_user: dict = Depends(get_current_user),
):
    """Enable or disable normal-mode live location sharing for the caller."""
    user_id = current_user["sub"]
    db = get_supabase_client(token=current_user.get("_token", ""))
    try:
        data = db.rpc(
            "set_live_location_sharing",
            {"p_user_id": user_id, "p_enabled": body.enabled},
        ).execute().data
    except Exception as exc:  # noqa: BLE001 - Supabase RPC errors vary by transport.
        err = str(exc)
        if "FORBIDDEN" in err or "42501" in err:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden.") from None
        logger.error("live_sharing_toggle_failed user_id=%s error_type=%s", user_id, type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Could not update sharing state.") from None

    row = _first_row(data)
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Could not update sharing state.")
    return row


@router.post("/live", response_model=LiveLocationResponse)
def upsert_live_location(
    body: LiveLocationUpsertRequest,
    current_user: dict = Depends(get_current_user),
):
    """Upsert the caller's latest location row while emergency or normal sharing is active."""
    user_id = current_user["sub"]
    _enforce_rate_limit(user_id, body.mode)

    db = get_supabase_client(token=current_user.get("_token", ""))
    try:
        data = db.rpc(
            "upsert_user_live_location",
            {
                "p_user_id": user_id,
                "p_latitude": body.latitude,
                "p_longitude": body.longitude,
                "p_accuracy_m": body.accuracy_m,
                "p_recorded_at": body.recorded_at.isoformat(),
                "p_mode": body.mode,
                "p_incident_id": str(body.incident_id) if body.incident_id else None,
            },
        ).execute().data
    except Exception as exc:  # noqa: BLE001 - Supabase RPC errors vary by transport.
        err = str(exc)
        if "FORBIDDEN" in err or "42501" in err:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden.") from None
        if "SHARING_INACTIVE" in err or "INCIDENT_CLOSED" in err or "LOCATION_SHARING_DISABLED" in err:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Location sharing is currently off or emergency has ended.",
            ) from None
        if "INVALID_LOCATION" in err or "INVALID_TIMESTAMP" in err or "INVALID_MODE" in err:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid location payload.") from None
        logger.error("live_location_upsert_failed user_id=%s mode=%s error_type=%s", user_id, body.mode, type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Could not store live location.") from None

    row = _first_row(data)
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Could not store live location.")
    return row


@router.get("/live/linked", response_model=LinkedLiveLocationsResponse)
def list_linked_live_locations(current_user: dict = Depends(get_current_user)):
    """Return latest live location & active SOS state for users linked to this guardian under RLS."""
    guardian_id = current_user["sub"]
    db = get_supabase_client(token=current_user.get("_token", ""))

    links = (
        db.table("guardian_links")
        .select("owner_id,priority")
        .eq("guardian_id", guardian_id)
        .eq("status", "accepted")
        .is_("revoked_at", "null")
        .order("priority")
        .execute()
        .data
    )
    if not links:
        return {"items": []}

    owner_ids = [link["owner_id"] for link in links]

    profiles_rows = db.table("profiles").select("id,display_name,phone_number").in_("id", owner_ids).execute().data
    profiles_by_id = {row["id"]: row for row in profiles_rows}

    now_iso = datetime.now(UTC).isoformat()
    active_incidents = (
        db.table("incidents")
        .select("id,owner_id,status,trigger,started_at")
        .in_("owner_id", owner_ids)
        .in_("status", ["active", "acknowledged"])
        .gt("expires_at", now_iso)
        .order("created_at", desc=True)
        .execute()
        .data
    )
    incident_by_owner: dict[str, dict] = {}
    for inc in active_incidents:
        incident_by_owner.setdefault(inc["owner_id"], inc)

    live_rows = db.table("user_live_locations").select("*").in_("user_id", owner_ids).execute().data
    live_by_user = {row["user_id"]: row for row in live_rows}

    items = []
    for owner_id in owner_ids:
        profile = profiles_by_id.get(owner_id, {})
        incident = incident_by_owner.get(owner_id)
        items.append(
            {
                "owner_id": owner_id,
                "display_name": profile.get("display_name"),
                "phone_number": profile.get("phone_number"),
                "active_incident_id": incident["id"] if incident else None,
                "active_incident_status": incident["status"] if incident else None,
                "active_incident_trigger": incident["trigger"] if incident else None,
                "active_incident_started_at": incident["started_at"] if incident else None,
                "location": live_by_user.get(owner_id),
            }
        )

    return {"items": items}
