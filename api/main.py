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
STAFF_KEY = os.environ.get("STAFF_KEY", "dev-staff-key")
CONSENT_VERSION = "2025-11"
AI_IDENTITY = {
    "name": "骑手报名 AI 助手",
    "model": "rules-mock-v1",
    "notice": "本服务由 AI 助手提供，回复仅供参考；重要政策以站点最新公示为准。",
}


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
    allow_origins=["*"],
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


def require_session(
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
    session = store.get_session_by_token(token) if token else None
    if session is None:
        raise ApiError(
            401,
            "unauthorized",
            "缺少或无效的会话令牌，请重新进入报名页。",
        )
    return session


def require_staff(x_staff_key: str | None = Header(default=None)) -> None:
    if not x_staff_key or not secrets.compare_digest(x_staff_key, STAFF_KEY):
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
    station: dict[str, Any], distance_km: float | None = None
) -> dict[str, Any]:
    name = quote(str(station["name"]))
    station_id = station["id"]
    return {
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
        "phone_display": station["manager_phone_display"],
        "virtual_phone": station["manager_virtual_phone"],
        "map_url": (
            "https://uri.amap.com/marker?position="
            f"{station['lng']},{station['lat']}&name={name}"
            "&src=rider-h5&coordinate=gaode&callnative=1"
        ),
    }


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
        "station": station_payload(station) if station else None,
    }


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


# ---------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------
class ConsentIn(BaseModel):
    consent_version: str = Field(min_length=1, max_length=40)
    source_channel: str | None = Field(default=None, max_length=80)


class SessionCreateIn(BaseModel):
    candidate_id: str | None = None
    source_channel: str | None = Field(default=None, max_length=80)


class MessageIn(BaseModel):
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
    with store.lock:
        consent_at = now_iso()
        session = new_candidate_session(
            body.source_channel,
            consent_version=body.consent_version,
            consent_at=consent_at,
        )
        candidate = store.candidates[session["candidate_id"]]
        consent_id = new_id("consent")
        store.consents[consent_id] = {
            "id": consent_id,
            "candidate_id": candidate["id"],
            "version": body.consent_version,
            "agreed": True,
            "agreed_at": consent_at,
            "retention_until": candidate["retention_until"],
            "source_channel": candidate["source_channel"],
        }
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
async def create_agent_session(body: SessionCreateIn) -> dict[str, Any]:
    with store.lock:
        candidate_id = body.candidate_id
        if candidate_id:
            candidate = store.candidates.get(candidate_id)
            if candidate is None:
                raise ApiError(404, "candidate_not_found", "候选人不存在。")
            session = store.create_session(candidate)
            agent.start_session(store, session)
        else:
            session = new_candidate_session(body.source_channel or "direct")
            candidate = store.candidates[session["candidate_id"]]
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
    payload = session_payload(session)
    payload["session_token"] = session["token"]
    return payload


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
        message = agent.handle_message(store, session, content)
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
        missing = [
            field for field in agent.FIELD_ORDER if field not in profile
        ]
        if not missing and session["stage"] in ("collecting", "completed"):
            session["stage"] = "completed"
            session["current_field"] = None
            if candidate.get("status") in ("collecting", "complete"):
                candidate["status"] = "complete"
        elif missing and session["stage"] == "collecting":
            session["current_field"] = missing[0]
        store.emit(
            "candidate.updated",
            {
                "candidate_id": candidate["id"],
                "fields": agent.progress_fields(profile),
            },
        )
    return me_payload(session)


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
        for booking_id, booking in list(store.bookings.items()):
            if booking["candidate_id"] == candidate_id:
                store.bookings.pop(booking_id, None)
        store.sessions.pop(session["id"], None)
        store.sessions_by_token.pop(session["token"], None)
        store.candidates.pop(candidate_id, None)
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
