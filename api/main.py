from __future__ import annotations

import json
import math
import os
import secrets
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import Depends, FastAPI, Header, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import agent
from .store import base_slots, new_id, now_iso, store

STATIC_DIR = Path(
    os.environ.get(
        "STATIC_DIR", str(Path(__file__).resolve().parents[1] / "dist")
    )
)
STAFF_KEY = os.environ.get("STAFF_KEY", "")
CONSENT_VERSION = "2025-11"
AI_IDENTITY = {
    "name": "骑手报名 AI 助手",
    "model": "rules-mock-v1",
    "notice": "本服务由 AI 助手提供，回复仅供参考；重要政策以站点最新公示为准。",
}
TERMINAL_STATUSES = {"handoff", "rejected"}


class ApiError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message


app = FastAPI(
    title="骑手招聘 · 求职者端 H5 API",
    version="1.0.0",
    description=(
        "任务 2/5（1807 骑手端 H5）的 mock 后端：同意、7 项字段收集、"
        "政策问答、站点推荐、预约、改约/取消、自助信息权利与转人工。"
        "所有数据为合成演示数据。"
    ),
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(ApiError)
async def api_error_handler(request: Any, exc: ApiError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"code": exc.code, "message": exc.message},
    )


@app.exception_handler(RequestValidationError)
async def validation_handler(
    request: Any, exc: RequestValidationError
) -> JSONResponse:
    errors = exc.errors()
    first = errors[0] if errors else {}
    loc = ".".join(
        str(part)
        for part in first.get("loc", [])
        if part not in ("body", "query", "path")
    )
    msg = first.get("msg", "请求参数不合法")
    return JSONResponse(
        status_code=422,
        content={
            "code": "validation_error",
            "message": f"{loc}: {msg}" if loc else msg,
        },
    )


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(
    request: Any, exc: StarletteHTTPException
) -> JSONResponse:
    code = "not_found" if exc.status_code == 404 else "http_error"
    return JSONResponse(
        status_code=exc.status_code,
        content={"code": code, "message": str(exc.detail)},
    )


@app.exception_handler(Exception)
async def unexpected_exception_handler(
    request: Any, exc: Exception
) -> JSONResponse:
    return JSONResponse(
        status_code=500,
        content={
            "code": "internal_error",
            "message": "服务器内部错误，请稍后重试。",
        },
    )


def erase_candidate(candidate_id: str) -> None:
    with store.lock:
        for booking_id, booking in list(store.bookings.items()):
            if booking["candidate_id"] == candidate_id:
                store.bookings.pop(booking_id, None)
        for session_id, item in list(store.sessions.items()):
            if item["candidate_id"] == candidate_id:
                store.sessions_by_token.pop(item["token"], None)
                store.sessions.pop(session_id, None)
        for consent_id, consent in list(store.consents.items()):
            if consent["candidate_id"] == candidate_id:
                store.consents.pop(consent_id, None)
        for handoff_id, handoff in list(store.handoffs.items()):
            if handoff["candidate_id"] == candidate_id:
                store.handoffs.pop(handoff_id, None)
        store.candidates.pop(candidate_id, None)
        store.events[:] = [event for event in store.events
                           if event["data"].get("candidate_id") != candidate_id]


@app.middleware("http")
async def protect_private_responses(request: Any, call_next: Any) -> Response:
    if request.url.path.startswith("/api/"):
        with store.lock:
            now = now_iso()
            for key, candidate in list(store.candidates.items()):
                if candidate["retention_until"] <= now:
                    erase_candidate(key)
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def bearer_token(authorization: str | None) -> str:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization.split(" ", 1)[1].strip()
    return ""


def require_session(
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    token = bearer_token(authorization)
    session = store.get_session_by_token(token) if token else None
    if session is None:
        raise ApiError(
            401,
            "unauthorized",
            "缺少或无效的会话令牌，请重新进入报名页。",
        )
    return session


def require_staff(x_staff_key: str | None = Header(default=None)) -> None:
    if not STAFF_KEY or not x_staff_key or not secrets.compare_digest(x_staff_key.encode(), STAFF_KEY.encode()):
        raise ApiError(403, "forbidden", "需要员工权限。")


def haversine_km(
    lat1: float, lng1: float, lat2: float, lng2: float
) -> float:
    radius = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    value = (
        math.sin(dphi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    )
    return 2 * radius * math.asin(math.sqrt(value))


def station_payload(
    station: dict[str, Any],
    distance_km: float | None = None,
    *,
    include_contact: bool = False,
) -> dict[str, Any]:
    name = quote(str(station["name"]))
    station_id = station["id"]
    payload = {
        "id": station_id,
        "name": station["name"],
        "address": station["address"],
        "lat": station["lat"],
        "lng": station["lng"],
        "distance_km": round(
            float(
                distance_km
                if distance_km is not None
                else station["default_distance"]
            ),
            1,
        ),
        "open_quota": store.station_open_quota(station_id),
        "slots": store.station_slots(station_id),
        "map_url": (
            "https://uri.amap.com/marker?position="
            f"{station['lng']},{station['lat']}&name={name}"
            "&src=rider-h5&coordinate=gaode&callnative=1"
        ),
    }
    if include_contact:
        payload["phone_display"] = station["manager_phone_display"]
        payload["virtual_phone"] = station["manager_virtual_phone"]
    return payload


def booking_payload(booking: dict[str, Any]) -> dict[str, Any]:
    station = store.stations.get(booking["station_id"])
    return {
        "id": booking["id"],
        "candidate_id": booking["candidate_id"],
        "station_id": booking["station_id"],
        "slot_start": booking["slot_start"],
        "status": booking["status"],
        "created_at": booking.get("created_at"),
        "updated_at": booking.get("updated_at"),
        "station": (
            station_payload(station, include_contact=True) if station else None
        ),
    }


def refresh_sessions(candidate: dict[str, Any]) -> None:
    """Keep every conversation on the same candidate at the same prompt."""
    missing = next((key for key in agent.FIELD_ORDER if key not in candidate["profile"]), None)
    stage = {"handoff": "handoff", "rejected": "ended_minor"}.get(
        candidate["status"], "collecting" if missing else "completed"
    )
    for chat in store.sessions.values():
        if chat["candidate_id"] != candidate["id"]:
            continue
        if chat["stage"] != stage or (stage == "collecting" and chat["current_field"] != missing):
            agent.start_session(store, chat)


def session_payload(session: dict[str, Any]) -> dict[str, Any]:
    candidate = store.candidates.get(session["candidate_id"]) or {}
    profile = candidate.get("profile") or {}
    booking = store.active_booking_for_candidate(session["candidate_id"])
    last_assistant = next(
        (
            message
            for message in reversed(session["messages"])
            if message.get("role") == "assistant"
        ),
        None,
    )
    return {
        "session_id": session["id"],
        "candidate_id": session["candidate_id"],
        "stage": session["stage"],
        "current_field": session.get("current_field"),
        "progress": agent.progress({"profile": profile}),
        "messages": session["messages"],
        "quick_replies": (last_assistant or {}).get("quick_replies", []),
        "actions": (last_assistant or {}).get("actions", []),
        "profile": profile,
        "labels": agent.FIELD_LABELS,
        "consent": {
            "version": candidate.get("consent_version"),
            "at": candidate.get("consent_at"),
            "retention_until": candidate.get("retention_until"),
        },
        "source_channel": candidate.get("source_channel"),
        "booking": booking_payload(booking) if booking else None,
        "ai_identity": AI_IDENTITY,
    }


def me_payload(session: dict[str, Any]) -> dict[str, Any]:
    candidate = store.candidates.get(session["candidate_id"]) or {}
    profile = candidate.get("profile") or {}
    booking = store.active_booking_for_candidate(session["candidate_id"])
    return {
        "candidate_id": candidate.get("id"),
        "session_id": session["id"],
        "profile": profile,
        "labels": agent.FIELD_LABELS,
        "field_order": agent.FIELD_ORDER,
        "progress": agent.progress({"profile": profile}),
        "status": candidate.get("status"),
        "stage": session["stage"],
        "source_channel": candidate.get("source_channel"),
        "consent": {
            "version": candidate.get("consent_version"),
            "at": candidate.get("consent_at"),
            "retention_until": candidate.get("retention_until"),
        },
        "booking": booking_payload(booking) if booking else None,
        "ai_identity": AI_IDENTITY,
    }


def new_candidate_session(
    source_channel: str | None,
    *,
    consent_version: str | None = None,
    consent_at: str | None = None,
) -> dict[str, Any]:
    candidate = store.create_candidate(
        source_channel,
        consent_version=consent_version,
        consent_at=consent_at,
        status="collecting",
    )
    session = store.create_session(candidate)
    agent.start_session(store, session)
    return session


def record_consent(
    candidate: dict[str, Any], version: str, agreed_at: str
) -> str:
    consent_id = new_id("consent")
    store.consents[consent_id] = {
        "id": consent_id,
        "candidate_id": candidate["id"],
        "version": version,
        "agreed": True,
        "agreed_at": agreed_at,
        "retention_until": candidate["retention_until"],
        "source_channel": candidate["source_channel"],
    }
    return consent_id


# ---------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------
class ConsentIn(BaseModel):
    consent_version: str = Field(min_length=1, max_length=40)
    source_channel: str | None = Field(default=None, max_length=80)


class SessionCreateIn(BaseModel):
    candidate_id: str | None = None
    source_channel: str | None = Field(default=None, max_length=80)
    consent_version: str | None = Field(default=None, max_length=40)


class MessageIn(BaseModel):
    expected_field: str | None = None
    text: str = Field(min_length=1, max_length=500)


class BookingIn(BaseModel):
    station_id: str
    slot_start: str
    candidate_id: str | None = None


class RescheduleIn(BaseModel):
    slot_start: str
    station_id: str | None = None


class HandoffIn(BaseModel):
    reason: str | None = Field(default=None, max_length=200)


class ProfileUpdateIn(BaseModel):
    name: str | None = None
    birth_ym: str | None = None
    area_text: str | None = None
    job_type: str | None = None
    has_ebike: bool | None = None
    start_text: str | None = None
    experience_text: str | None = None


class TokenizeIn(BaseModel):
    type: str = Field(min_length=1, max_length=30)
    value: str = Field(min_length=1, max_length=200)


class DetokenizeIn(BaseModel):
    token: str = Field(min_length=1, max_length=200)
    reason: str = Field(min_length=1, max_length=200)


# ---------------------------------------------------------------------------
# Consent / session / conversation
# ---------------------------------------------------------------------------
@app.post("/api/v1/consents", status_code=201)
async def create_consent(body: ConsentIn) -> dict[str, Any]:
    if body.consent_version != CONSENT_VERSION:
        raise ApiError(
            400,
            "consent_version_mismatch",
            "授权书版本已更新，请刷新后重新阅读并同意。",
        )
    with store.lock:
        consent_at = now_iso()
        session = new_candidate_session(
            body.source_channel,
            consent_version=body.consent_version,
            consent_at=consent_at,
        )
        candidate = store.candidates[session["candidate_id"]]
        consent_id = record_consent(
            candidate, body.consent_version, consent_at
        )
        store.emit(
            "candidate.created",
            {
                "candidate_id": candidate["id"],
                "source_channel": candidate["source_channel"],
                "consent_version": body.consent_version,
            },
        )
        payload = session_payload(session)
        payload.update(
            {
                "session_token": session["token"],
                "consent_id": consent_id,
                "consent_version": body.consent_version,
                "consent_at": consent_at,
                "retention_until": candidate["retention_until"],
            }
        )
        return payload


@app.post("/api/v1/agent/sessions", status_code=201)
async def create_agent_session(
    body: SessionCreateIn,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    with store.lock:
        candidate_id = body.candidate_id
        if candidate_id:
            actor = store.get_session_by_token(bearer_token(authorization))
            if actor is None or actor["candidate_id"] != candidate_id:
                raise ApiError(
                    401,
                    "unauthorized",
                    "缺少或无效的会话令牌，请重新进入报名页。",
                )
            candidate = store.candidates.get(candidate_id)
            if candidate is None:
                raise ApiError(404, "candidate_not_found", "候选人不存在。")
            if (
                candidate.get("consent_version") != CONSENT_VERSION
                or not candidate.get("consent_at")
            ):
                raise ApiError(
                    403,
                    "consent_required",
                    "请先完成个人信息处理授权后再创建会话。",
                )
            if candidate.get("status") in TERMINAL_STATUSES:
                raise ApiError(
                    409,
                    "session_locked",
                    "当前报名已结束或已转人工，无法重新开始。",
                )
            session = store.create_session(candidate)
            agent.start_session(store, session)
        else:
            if body.consent_version != CONSENT_VERSION:
                raise ApiError(
                    400,
                    "consent_required",
                    "请先阅读并同意当前版本的《个人信息处理授权书》。",
                )
            consent_at = now_iso()
            session = new_candidate_session(
                body.source_channel or "direct",
                consent_version=CONSENT_VERSION,
                consent_at=consent_at,
            )
            candidate = store.candidates[session["candidate_id"]]
            record_consent(candidate, CONSENT_VERSION, consent_at)
            store.emit(
                "candidate.created",
                {
                    "candidate_id": candidate["id"],
                    "source_channel": candidate["source_channel"],
                    "consent_version": candidate.get("consent_version"),
                },
            )
        payload = session_payload(session)
        payload["session_token"] = session["token"]
        return {
            "session_id": session["id"],
            "session_token": session["token"],
            "state": payload,
        }


@app.get("/api/v1/agent/sessions/{session_id}")
async def get_agent_session(
    session_id: str,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    if session["id"] != session_id:
        raise ApiError(403, "forbidden", "无权访问该会话。")
    return session_payload(session)


@app.post("/api/v1/agent/sessions/{session_id}/messages")
async def post_agent_message(
    session_id: str,
    body: MessageIn,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    if session["id"] != session_id:
        raise ApiError(403, "forbidden", "无权访问该会话。")
    content = body.text.strip()
    if not content:
        raise ApiError(400, "empty_message", "消息不能为空。")
    with store.lock:
        if "expected_field" not in body.model_fields_set or body.expected_field != session["current_field"]:
            raise ApiError(409, "stale_prompt", "报名资料已在其他页面更新，请刷新后重新回答。")
        message = agent.handle_message(store, session, content)
        refresh_sessions(store.candidates[session["candidate_id"]])
        payload = session_payload(session)
    return {
        "reply": message.get("text", ""),
        "quick_replies": message.get("quick_replies", []),
        "progress": payload["progress"],
        "actions": message.get("actions", []),
        "policy": message.get("policy"),
        "message": message,
        "state": payload,
    }


@app.post("/api/v1/handoff")
async def request_handoff(
    body: HandoffIn | None = None,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    with store.lock:
        message = agent.trigger_handoff(
            store, session, (body.reason if body else None) or "user_requested"
        )
        refresh_sessions(store.candidates[session["candidate_id"]])
        payload = session_payload(session)
    return {
        "status": "handoff",
        "message": message.get("text", ""),
        "session": payload,
    }



@app.post("/api/v1/agent/sessions/{session_id}/handoff")
async def request_session_handoff(
    session_id: str,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    if session["id"] != session_id:
        raise ApiError(403, "forbidden", "无权访问该会话。")
    return await request_handoff(body=None, session=session)


# ---------------------------------------------------------------------------
# Stations / bookings
# ---------------------------------------------------------------------------
def area_match_penalty(area_text: str | None, station: dict[str, Any]) -> int:
    if not area_text:
        return 0
    text = area_text.strip()
    for key in ("思明", "湖里", "集美"):
        if key in text:
            return 0 if key in station["name"] or key in station["address"] else 1
    return 0


@app.get("/api/v1/stations")
async def list_stations(
    area_text: str | None = Query(default=None, max_length=80),
    lat: float | None = Query(default=None, ge=-90, le=90),
    lng: float | None = Query(default=None, ge=-180, le=180),
) -> dict[str, Any]:
    stations: list[tuple[int, float, dict[str, Any]]] = []
    for station in store.stations.values():
        if lat is not None and lng is not None:
            distance = haversine_km(lat, lng, station["lat"], station["lng"])
        else:
            distance = float(station["default_distance"])
        stations.append(
            (area_match_penalty(area_text, station), distance, station)
        )
    stations.sort(key=lambda item: (item[0], item[1]))
    return {
        "stations": [
            station_payload(station, distance)
            for _, distance, station in stations
        ],
        "area_text": area_text,
        "generated_at": now_iso(),
    }


@app.post("/api/v1/bookings", status_code=201)
async def create_booking(
    body: BookingIn,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    with store.lock:
        candidate = store.candidates.get(session["candidate_id"])
        if candidate is None:
            raise ApiError(404, "candidate_not_found", "候选人不存在。")
        if body.candidate_id is not None and body.candidate_id != candidate["id"]:
            raise ApiError(403, "forbidden", "报名人与当前会话不一致。")
        if len(agent.progress_fields(candidate.get("profile") or {})) < len(
            agent.FIELD_ORDER
        ):
            raise ApiError(
                409,
                "profile_incomplete",
                "请先完成 7 项报名信息收集。",
            )
        if candidate.get("status") in ("handoff", "rejected"):
            raise ApiError(409, "not_eligible", "当前状态无法预约，请联系人工客服。")
        if store.active_booking_for_candidate(candidate["id"]):
            raise ApiError(
                409,
                "already_booked",
                "你已有一条有效预约，请到结果页改约或取消。",
            )
        station = store.stations.get(body.station_id)
        if station is None:
            raise ApiError(404, "station_not_found", "站点不存在。")
        if store.station_open_quota(body.station_id) <= 0:
            raise ApiError(409, "station_full", "该站点名额已满，请换一个站点。")
        available = store.station_slots(body.station_id)
        if body.slot_start not in available:
            if body.slot_start in base_slots():
                raise ApiError(
                    409,
                    "slot_unavailable",
                    "该时段刚刚约满，请换一个时段。",
                )
            raise ApiError(
                400,
                "invalid_slot",
                "预约时段不合法，请刷新可约时段。",
            )
        booking = {
            "id": new_id("booking"),
            "candidate_id": candidate["id"],
            "station_id": body.station_id,
            "slot_start": body.slot_start,
            "status": "booked",
            "created_at": now_iso(),
            "updated_at": now_iso(),
        }
        store.bookings[booking["id"]] = booking
        candidate["station_id"] = body.station_id
        candidate["status"] = "booked"
        candidate["updated_at"] = now_iso()
        session["booking_id"] = booking["id"]
        store.emit(
            "booking.created",
            {
                "booking_id": booking["id"],
                "candidate_id": candidate["id"],
                "station_id": body.station_id,
                "slot_start": body.slot_start,
            },
        )
        return booking_payload(booking)


@app.get("/api/v1/bookings/{booking_id}")
async def get_booking(
    booking_id: str,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    store.expire_bookings()
    booking = store.bookings.get(booking_id)
    if booking is None:
        raise ApiError(404, "booking_not_found", "预约不存在。")
    if booking["candidate_id"] != session["candidate_id"]:
        raise ApiError(403, "forbidden", "无权查看该预约。")
    return booking_payload(booking)


@app.post("/api/v1/bookings/{booking_id}/reschedule")
async def reschedule_booking(
    booking_id: str,
    body: RescheduleIn,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    with store.lock:
        store.expire_bookings()
        booking = store.bookings.get(booking_id)
        if booking is None:
            raise ApiError(404, "booking_not_found", "预约不存在。")
        if booking["candidate_id"] != session["candidate_id"]:
            raise ApiError(403, "forbidden", "无权修改该预约。")
        if booking["status"] != "booked":
            raise ApiError(409, "not_active", "该预约已取消或已完成。")
        candidate = store.candidates.get(session["candidate_id"])
        if candidate is None:
            raise ApiError(404, "candidate_not_found", "候选人不存在。")
        if candidate["status"] in TERMINAL_STATUSES:
            raise ApiError(409, "not_eligible", "当前状态无法改约。")
        target_station_id = body.station_id or booking["station_id"]
        station = store.stations.get(target_station_id)
        if station is None:
            raise ApiError(404, "station_not_found", "站点不存在。")
        if (
            target_station_id == booking["station_id"]
            and body.slot_start == booking["slot_start"]
        ):
            return booking_payload(booking)
        if target_station_id != booking["station_id"]:
            if store.station_open_quota(target_station_id) <= 0:
                raise ApiError(409, "station_full", "该站点名额已满。")
        available = store.station_slots(target_station_id)
        if body.slot_start not in available:
            if body.slot_start in base_slots():
                raise ApiError(409, "slot_unavailable", "该时段刚刚约满。")
            raise ApiError(400, "invalid_slot", "预约时段不合法。")
        store.expire_bookings()
        if booking["status"] != "booked":
            raise ApiError(409, "not_active", "原预约已过期，请重新预约。")
        old_station_id = booking["station_id"]
        booking["station_id"] = target_station_id
        booking["slot_start"] = body.slot_start
        booking["updated_at"] = now_iso()
        candidate["station_id"] = target_station_id
        candidate["updated_at"] = now_iso()
        store.emit(
            "booking.updated",
            {
                "booking_id": booking["id"],
                "candidate_id": candidate["id"],
                "from_station_id": old_station_id,
                "to_station_id": target_station_id,
                "slot_start": body.slot_start,
            },
        )
        return booking_payload(booking)


@app.post("/api/v1/bookings/{booking_id}/cancel")
async def cancel_booking(
    booking_id: str,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    with store.lock:
        store.expire_bookings()
        booking = store.bookings.get(booking_id)
        if booking is None:
            raise ApiError(404, "booking_not_found", "预约不存在。")
        if booking["candidate_id"] != session["candidate_id"]:
            raise ApiError(403, "forbidden", "无权取消该预约。")
        if booking["status"] != "booked":
            raise ApiError(409, "not_active", "该预约已取消或已完成。")
        booking["status"] = "cancelled"
        booking["updated_at"] = now_iso()
        candidate = store.candidates.get(session["candidate_id"])
        if candidate is not None:
            if candidate["status"] == "booked":
                candidate["status"] = "complete"
            candidate["station_id"] = None
            candidate["updated_at"] = now_iso()
        session["booking_id"] = None
        store.emit(
            "booking.cancelled",
            {
                "booking_id": booking["id"],
                "candidate_id": booking["candidate_id"],
                "station_id": booking["station_id"],
                "slot_start": booking["slot_start"],
            },
        )
        return booking_payload(booking)


# ---------------------------------------------------------------------------
# Self-service candidate rights
# ---------------------------------------------------------------------------
@app.get("/api/v1/me")
async def get_me(
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    return me_payload(session)


@app.patch("/api/v1/me")
async def patch_me(
    body: ProfileUpdateIn,
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    candidate = store.candidates.get(session["candidate_id"])
    if candidate is None:
        raise ApiError(404, "candidate_not_found", "候选人不存在。")
    updates = body.model_dump(exclude_unset=True)
    parsed: dict[str, Any] = {}
    for field, raw in updates.items():
        if raw is None:
            continue
        ok, value, error = agent.parse_field(field, raw)
        if not ok:
            label = agent.FIELD_LABELS.get(field, field)
            raise ApiError(400, "invalid_field", f"{label}：{error}")
        parsed[field] = value
    with store.lock:
        profile = candidate.setdefault("profile", {})
        prospective_birth = parsed.get("birth_ym", profile.get("birth_ym"))
        if prospective_birth and agent.is_minor(str(prospective_birth)):
            raise ApiError(
                400, "minor_not_eligible", "未满 18 周岁不能报名骑手岗位。"
            )
        for field, value in parsed.items():
            profile[field] = value
            if field != "name":
                candidate[field] = value
        candidate["updated_at"] = now_iso()
        if candidate["status"] == "collecting" and all(key in profile for key in agent.FIELD_ORDER):
            candidate["status"] = "complete"
        refresh_sessions(candidate)
        store.emit(
            "candidate.updated",
            {
                "candidate_id": candidate["id"],
                "fields": agent.progress_fields(profile),
            },
        )
    return {**me_payload(session), "state": session_payload(session)}


@app.get("/api/v1/me/export")
async def export_me(
    session: dict[str, Any] = Depends(require_session),
) -> Response:
    candidate = store.candidates.get(session["candidate_id"]) or {}
    booking = store.active_booking_for_candidate(session["candidate_id"])
    data = {
        "exported_at": now_iso(),
        "candidate": {
            "id": candidate.get("id"),
            "profile": candidate.get("profile") or {},
            "status": candidate.get("status"),
            "source_channel": candidate.get("source_channel"),
            "consent_version": candidate.get("consent_version"),
            "consent_at": candidate.get("consent_at"),
            "retention_until": candidate.get("retention_until"),
        },
        "booking": booking_payload(booking) if booking else None,
        "messages": session["messages"],
        "note": "演示环境导出副本：数据均为合成示例。",
    }
    content = json.dumps(data, ensure_ascii=False, indent=2)
    filename = f"rider-info-{candidate.get('id', 'unknown')}.json"
    return Response(
        content=content,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        },
    )


@app.post("/api/v1/me/withdraw")
async def withdraw_me(
    session: dict[str, Any] = Depends(require_session),
) -> dict[str, Any]:
    with store.lock:
        candidate_id = session["candidate_id"]
        erase_candidate(candidate_id)
        store.emit(
            "candidate.updated",
            {"candidate_id": candidate_id, "withdrawn": True},
        )
    return {
        "success": True,
        "message": "已撤回授权并删除报名信息与会话。本地缓存已由客户端清理。",
    }


# ---------------------------------------------------------------------------
# Vault mock (tokenize / detokenize with staff permission + reason + audit)
# ---------------------------------------------------------------------------
@app.post("/api/v1/vault/tokenize")
async def vault_tokenize(body: TokenizeIn) -> dict[str, Any]:
    with store.lock:
        token = new_id("tok")
        store.vault[token] = {
            "type": body.type,
            "value": body.value,
            "created_at": now_iso(),
        }
    return {"token": token}


@app.post("/api/v1/vault/detokenize")
async def vault_detokenize(
    body: DetokenizeIn,
    _: None = Depends(require_staff),
) -> dict[str, Any]:
    reason = body.reason.strip()
    if not reason:
        raise ApiError(400, "reason_required", "查看完整信息必须填写原因。")
    entry = store.vault.get(body.token)
    if entry is None:
        raise ApiError(404, "token_not_found", "令牌不存在。")
    store.emit(
        "vault.detokenized",
        {
            "token": body.token,
            "type": entry["type"],
            "reason": reason,
            "at": now_iso(),
        },
    )
    return {"type": entry["type"], "value": entry["value"]}


# ---------------------------------------------------------------------------
# Health and SPA hosting
# ---------------------------------------------------------------------------
@app.get("/api/v1/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "rider-h5-api",
        "mode": "mock",
        "time": now_iso(),
        "consent_version": CONSENT_VERSION,
    }


@app.get("/{full_path:path}", include_in_schema=False)
async def serve_spa(full_path: str) -> Any:
    if full_path == "api" or full_path.startswith("api/"):
        raise ApiError(404, "not_found", "接口不存在。")
    if STATIC_DIR.is_dir():
        root = STATIC_DIR.resolve()
        target = (root / full_path).resolve()
        if (
            full_path
            and target.is_file()
            and (target == root or root in target.parents)
        ):
            return FileResponse(target)
        index = root / "index.html"
        if index.is_file():
            return FileResponse(index)
    return JSONResponse(
        {
            "name": "rider-h5-api",
            "docs": "/docs",
            "message": "前端尚未构建；本地开发请运行 npm run dev。",
        }
    )
