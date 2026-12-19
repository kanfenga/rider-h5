from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

DEMO_SIGNING_KEY = secrets.token_hex(32)
TZ = timezone(timedelta(hours=8))


def now_iso() -> str:
    return datetime.now(TZ).isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def base_slots() -> list[str]:
    """Return bookable slots for the next three days (demo data)."""
    now = datetime.now(TZ)
    slots: list[str] = []
    for offset in range(1, 4):
        day = (now + timedelta(days=offset)).date()
        for hour, minute in ((9, 0), (14, 0), (15, 30)):
            slots.append(
                datetime(
                    day.year, day.month, day.day, hour, minute, tzinfo=TZ
                ).isoformat(timespec="minutes")
            )
    return slots


STATION_DEFS: list[dict[str, Any]] = [
    {
        "id": "st_siming",
        "name": "思明·软件园站",
        "address": "厦门市思明区软件园二期观日路 18 号",
        "lat": 24.4858,
        "lng": 118.1775,
        "base_quota": 6,
        "default_distance": 1.2,
        "manager_phone_display": "400-100-1001 转 801",
        "manager_virtual_phone": "4001001001",
    },
    {
        "id": "st_huli",
        "name": "湖里·五缘湾站",
        "address": "厦门市湖里区五缘湾道 88 号",
        "lat": 24.5260,
        "lng": 118.1760,
        "base_quota": 4,
        "default_distance": 3.4,
        "manager_phone_display": "400-100-1002 转 802",
        "manager_virtual_phone": "4001001002",
    },
    {
        "id": "st_jimei",
        "name": "集美·诚毅站",
        "address": "厦门市集美区诚毅中路 66 号",
        "lat": 24.5930,
        "lng": 118.0990,
        "base_quota": 5,
        "default_distance": 6.8,
        "manager_phone_display": "400-100-1003 转 803",
        "manager_virtual_phone": "4001001003",
    },
]


class Store:
    """In-memory mock store for the rider recruitment H5 demo."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.reset()

    def reset(self) -> None:
        with self.lock:
            self.candidates: dict[str, dict[str, Any]] = {}
            self.sessions: dict[str, dict[str, Any]] = {}
            self.sessions_by_token: dict[str, dict[str, Any]] = {}
            self.bookings: dict[str, dict[str, Any]] = {}
            self.consents: dict[str, dict[str, Any]] = {}
            self.vault: dict[str, dict[str, str]] = {}
            self.handoffs: dict[str, dict[str, Any]] = {}
            self.events: list[dict[str, Any]] = []
            self.stations: dict[str, dict[str, Any]] = {
                station["id"]: dict(station) for station in STATION_DEFS
            }

    # ----- outbox / webhook event mock ---------------------------------
    def emit(self, event_type: str, data: dict[str, Any]) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": new_id("evt"),
            "type": event_type,
            "created_at": now_iso(),
            "data": data,
        }
        raw = json.dumps(
            payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        secret = os.environ.get("WEBHOOK_SECRET") or DEMO_SIGNING_KEY
        signature = "sha256=" + hmac.new(
            secret.encode("utf-8"), raw, hashlib.sha256
        ).hexdigest()
        entry = dict(payload, signature=signature)
        with self.lock:
            self.events.append(entry)
        return entry

    # ----- candidates / sessions ---------------------------------------
    def create_candidate(
        self,
        source_channel: str | None,
        consent_version: str | None = None,
        consent_at: str | None = None,
        status: str = "collecting",
    ) -> dict[str, Any]:
        candidate_id = new_id("cand")
        created = now_iso()
        retention = (
            datetime.now(TZ) + timedelta(days=90)
        ).isoformat(timespec="seconds")
        candidate: dict[str, Any] = {
            "id": candidate_id,
            "name_token": new_id("name"),
            "phone_token": new_id("phone"),
            "birth_ym": None,
            "area_text": None,
            "job_type": None,
            "has_ebike": None,
            "start_text": None,
            "experience_text": None,
            "health_cert": "unknown",
            "source_channel": source_channel or "direct",
            "station_id": None,
            "status": status,
            "consent_version": consent_version,
            "consent_at": consent_at,
            "retention_until": retention,
            "created_at": created,
            "updated_at": created,
            # The mock keeps the demo-entered values here. In production these
            # live in the vault / token service (task 5).
            "profile": {},
            "masked_phone": "138****8000",
        }
        with self.lock:
            self.candidates[candidate_id] = candidate
        return candidate

    def create_session(self, candidate: dict[str, Any]) -> dict[str, Any]:
        session_id = new_id("sess")
        token = secrets.token_urlsafe(32)
        session: dict[str, Any] = {
            "id": session_id,
            "token": token,
            "candidate_id": candidate["id"],
            "source_channel": candidate["source_channel"],
            "messages": [],
            "stage": "collecting",
            "current_field": None,
            "booking_id": None,
        }
        with self.lock:
            self.sessions[session_id] = session
            self.sessions_by_token[token] = session
        return session

    def get_session_by_token(self, token: str) -> dict[str, Any] | None:
        with self.lock:
            return self.sessions_by_token.get(token)

    # ----- stations / bookings -----------------------------------------
    def expire_bookings(self) -> None:
        with self.lock:
            now = datetime.now(TZ)
            for item in self.bookings.values():
                if item["status"] != "booked" or datetime.fromisoformat(item["slot_start"]) > now:
                    continue
                item.update(status="expired", updated_at=now_iso())
                candidate = self.candidates.get(item["candidate_id"])
                if candidate:
                    candidate.update(station_id=None, updated_at=now_iso())
                    if candidate["status"] == "booked":
                        candidate["status"] = "complete"
                self.emit("booking.expired", {"candidate_id": item["candidate_id"],
                                              "booking_id": item.get("id"),
                                              "station_id": item["station_id"]})
                for session in self.sessions.values():
                    if session.get("booking_id") == item.get("id"):
                        session["booking_id"] = None

    def station_open_quota(self, station_id: str) -> int:
        self.expire_bookings()
        station = self.stations[station_id]
        active = sum(
            1
            for booking in self.bookings.values()
            if booking["station_id"] == station_id
            and booking["status"] == "booked"
        )
        return max(0, int(station["base_quota"]) - active)

    def station_slots(self, station_id: str) -> list[str]:
        self.expire_bookings()
        booked = {
            booking["slot_start"]
            for booking in self.bookings.values()
            if booking["station_id"] == station_id
            and booking["status"] == "booked"
        }
        return [slot for slot in base_slots() if slot not in booked]

    def active_booking_for_candidate(self, candidate_id: str) -> dict[str, Any] | None:
        self.expire_bookings()
        for booking in self.bookings.values():
            if (
                booking["candidate_id"] == candidate_id
                and booking["status"] == "booked"
            ):
                return booking
        return None


store = Store()
