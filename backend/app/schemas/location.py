from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, field_validator


class LiveSharingToggleRequest(BaseModel):
    enabled: bool


class LiveLocationUpsertRequest(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    accuracy_m: float | None = Field(None, ge=0.0, le=100000.0)
    recorded_at: AwareDatetime
    mode: Literal["normal", "emergency"]
    incident_id: UUID | None = None

    @field_validator("recorded_at")
    @classmethod
    def validate_recorded_at(cls, value: AwareDatetime) -> AwareDatetime:
        now = datetime.now(UTC)
        if value > now + timedelta(minutes=5):
            raise ValueError("recorded_at cannot be more than 5 minutes in the future")
        if value < now - timedelta(hours=24):
            raise ValueError("recorded_at cannot be older than 24 hours")
        return value


class LiveLocationResponse(BaseModel):
    user_id: UUID
    incident_id: UUID | None = None
    mode: Literal["off", "normal", "emergency"]
    is_sharing: bool
    latitude: float | None = None
    longitude: float | None = None
    accuracy_m: float | None = None
    recorded_at: datetime | None = None
    server_received_at: datetime
    updated_at: datetime


class LinkedUserLiveLocationItem(BaseModel):
    owner_id: UUID
    display_name: str | None = None
    phone_number: str | None = None
    active_incident_id: UUID | None = None
    active_incident_status: str | None = None
    active_incident_trigger: str | None = None
    active_incident_started_at: datetime | None = None
    location: LiveLocationResponse | None = None


class LinkedLiveLocationsResponse(BaseModel):
    items: list[LinkedUserLiveLocationItem]
