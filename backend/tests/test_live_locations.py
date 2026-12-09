"""Tests for single-row upserted live location sharing, validation, RLS access, and SQL invariants."""
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.api.v1.locations import reset_location_rate_limiter
from app.core.security import get_current_user
from app.main import app

ROOT = Path(__file__).resolve().parents[2]
OWNER_ID = str(uuid4())
GUARDIAN_ID = str(uuid4())
INCIDENT_ID = str(uuid4())
NOW = datetime.now(UTC).isoformat()


def _mock_user(user_id: str):
    def _dep():
        return {"sub": user_id, "role": "authenticated", "_token": "tok"}
    return _dep


def _live_row(**overrides):
    row = {
        "user_id": OWNER_ID,
        "incident_id": None,
        "mode": "normal",
        "is_sharing": True,
        "latitude": 28.6139,
        "longitude": 77.2090,
        "accuracy_m": 12.5,
        "recorded_at": NOW,
        "server_received_at": NOW,
        "updated_at": NOW,
    }
    row.update(overrides)
    return row


def _make_db(*, table_rows=None, rpc_data=None, rpc_error=None):
    db = MagicMock()
    table_rows = table_rows or {}

    def _table(name):
        t = MagicMock()
        q = MagicMock()
        for method in ("select", "eq", "is_", "in_", "gt", "order", "limit"):
            getattr(q, method).return_value = q

        def _execute():
            m = MagicMock()
            m.data = table_rows.get(name, [])
            return m

        q.execute.side_effect = _execute
        t.select.return_value = q
        return t

    db.table.side_effect = _table

    rpc_q = MagicMock()

    def _rpc_execute():
        if rpc_error:
            raise rpc_error
        m = MagicMock()
        m.data = rpc_data if rpc_data is not None else []
        return m

    rpc_q.execute.side_effect = _rpc_execute
    db.rpc.return_value = rpc_q
    return db


@pytest.fixture(autouse=True)
def _clean():
    app.dependency_overrides = {}
    reset_location_rate_limiter()
    yield
    app.dependency_overrides = {}
    reset_location_rate_limiter()


client = TestClient(app, raise_server_exceptions=False)


class TestLiveLocationAuthAndValidation:
    def test_requires_authentication(self):
        assert client.get("/api/v1/locations/live/status").status_code in (401, 403)
        assert client.post("/api/v1/locations/live/sharing", json={"enabled": True}).status_code in (401, 403)
        assert client.post("/api/v1/locations/live", json={
            "latitude": 28.6, "longitude": 77.2, "accuracy_m": 10, "recorded_at": NOW, "mode": "normal",
        }).status_code in (401, 403)
        assert client.get("/api/v1/locations/live/linked").status_code in (401, 403)

    @pytest.mark.parametrize("bad_fields", [
        {"latitude": -91.0},
        {"latitude": 91.0},
        {"longitude": -181.0},
        {"longitude": 181.0},
        {"accuracy_m": -1.0},
        {"mode": "invalid"},
        {"recorded_at": (datetime.now(UTC) + timedelta(minutes=10)).isoformat()},
        {"recorded_at": (datetime.now(UTC) - timedelta(hours=30)).isoformat()},
    ])
    def test_rejects_invalid_coordinates_accuracy_mode_and_timestamp(self, bad_fields):
        app.dependency_overrides[get_current_user] = _mock_user(OWNER_ID)
        payload = {
            "latitude": 28.6139,
            "longitude": 77.2090,
            "accuracy_m": 15.0,
            "recorded_at": NOW,
            "mode": "normal",
        }
        payload.update(bad_fields)
        r = client.post("/api/v1/locations/live", json=payload)
        assert r.status_code == 422


class TestLiveLocationSharingLifecycle:
    def test_status_defaults_to_off_when_no_row_exists(self):
        app.dependency_overrides[get_current_user] = _mock_user(OWNER_ID)
        db = _make_db(table_rows={"user_live_locations": []})
        with patch("app.api.v1.locations.get_supabase_client", return_value=db):
            r = client.get("/api/v1/locations/live/status")
        assert r.status_code == 200
        assert r.json()["is_sharing"] is False
        assert r.json()["mode"] == "off"

    def test_toggle_normal_sharing_on_and_off(self):
        app.dependency_overrides[get_current_user] = _mock_user(OWNER_ID)
        db_on = _make_db(rpc_data=[_live_row(mode="normal", is_sharing=True)])
        with patch("app.api.v1.locations.get_supabase_client", return_value=db_on):
            r_on = client.post("/api/v1/locations/live/sharing", json={"enabled": True})
        assert r_on.status_code == 200
        assert r_on.json()["is_sharing"] is True
        assert r_on.json()["mode"] == "normal"

        db_off = _make_db(rpc_data=[_live_row(mode="off", is_sharing=False)])
        with patch("app.api.v1.locations.get_supabase_client", return_value=db_off):
            r_off = client.post("/api/v1/locations/live/sharing", json={"enabled": False})
        assert r_off.status_code == 200
        assert r_off.json()["is_sharing"] is False
        assert r_off.json()["mode"] == "off"

    def test_upsert_normal_and_emergency_location(self):
        app.dependency_overrides[get_current_user] = _mock_user(OWNER_ID)
        row = _live_row(mode="emergency", incident_id=INCIDENT_ID, is_sharing=True)
        db = _make_db(rpc_data=[row])
        with patch("app.api.v1.locations.get_supabase_client", return_value=db):
            r = client.post("/api/v1/locations/live", json={
                "latitude": 28.6139,
                "longitude": 77.2090,
                "accuracy_m": 12.5,
                "recorded_at": NOW,
                "mode": "emergency",
                "incident_id": INCIDENT_ID,
            })
        assert r.status_code == 200
        body = r.json()
        assert body["mode"] == "emergency"
        assert body["incident_id"] == INCIDENT_ID
        assert body["is_sharing"] is True

    def test_upsert_rejected_when_sharing_off_or_incident_resolved(self):
        app.dependency_overrides[get_current_user] = _mock_user(OWNER_ID)
        db = _make_db(rpc_error=Exception("SHARING_INACTIVE"))
        with patch("app.api.v1.locations.get_supabase_client", return_value=db):
            r = client.post("/api/v1/locations/live", json={
                "latitude": 28.6139,
                "longitude": 77.2090,
                "accuracy_m": 12.5,
                "recorded_at": NOW,
                "mode": "normal",
            })
        assert r.status_code == 403

    def test_rate_limits_rapid_bursts(self):
        app.dependency_overrides[get_current_user] = _mock_user(OWNER_ID)
        db = _make_db(rpc_data=[_live_row()])
        payload = {
            "latitude": 28.6139,
            "longitude": 77.2090,
            "accuracy_m": 12.5,
            "recorded_at": NOW,
            "mode": "normal",
        }
        with patch("app.api.v1.locations.get_supabase_client", return_value=db):
            assert client.post("/api/v1/locations/live", json=payload).status_code == 200
            assert client.post("/api/v1/locations/live", json=payload).status_code == 429


class TestGuardianLinkedLocations:
    def test_guardian_receives_linked_user_live_location(self):
        app.dependency_overrides[get_current_user] = _mock_user(GUARDIAN_ID)
        db = _make_db(table_rows={
            "guardian_links": [{"owner_id": OWNER_ID, "priority": 1}],
            "profiles": [{"id": OWNER_ID, "display_name": "Asha", "phone_number": "+919999999999"}],
            "incidents": [{
                "id": INCIDENT_ID,
                "owner_id": OWNER_ID,
                "status": "active",
                "trigger": "manual",
                "started_at": NOW,
            }],
            "user_live_locations": [_live_row(mode="emergency", incident_id=INCIDENT_ID)],
        })
        with patch("app.api.v1.locations.get_supabase_client", return_value=db):
            r = client.get("/api/v1/locations/live/linked")
        assert r.status_code == 200
        items = r.json()["items"]
        assert len(items) == 1
        assert items[0]["owner_id"] == OWNER_ID
        assert items[0]["display_name"] == "Asha"
        assert items[0]["active_incident_id"] == INCIDENT_ID
        assert items[0]["location"]["mode"] == "emergency"

    def test_unlinked_or_revoked_guardian_sees_empty_list(self):
        app.dependency_overrides[get_current_user] = _mock_user(str(uuid4()))
        db = _make_db(table_rows={"guardian_links": []})
        with patch("app.api.v1.locations.get_supabase_client", return_value=db):
            r = client.get("/api/v1/locations/live/linked")
        assert r.status_code == 200
        assert r.json() == {"items": []}


def test_user_live_locations_migration_enforces_rls_and_security_definer():
    sql = (ROOT / "supabase/migrations/20261209000001_user_live_locations.sql").read_text(encoding="utf-8")
    assert "ALTER TABLE public.user_live_locations ENABLE ROW LEVEL SECURITY;" in sql
    assert "Accepted guardians can read linked user live location" in sql
    assert "SECURITY DEFINER" in sql
    assert "SET search_path = public, pg_temp" in sql
    assert "REVOKE ALL ON FUNCTION public.upsert_user_live_location" in sql
    assert "FROM PUBLIC, anon, service_role" in sql
    assert "ALTER PUBLICATION supabase_realtime ADD TABLE public.user_live_locations" in sql
