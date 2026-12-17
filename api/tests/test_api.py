from __future__ import annotations

import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from api.main import app
from api.store import store

client = TestClient(app)

FULL_VALUES = [
    "小陈",
    "1998-06",
    "厦门市思明区",
    "全职",
    "有电动车",
    "3天内",
    "无经验",
]


@pytest.fixture(autouse=True)
def clean_store():
    store.reset()
    yield
    store.reset()


def create_consent(source_channel: str = "qr_siming"):
    response = client.post(
        "/api/v1/consents",
        json={"consent_version": "2025-11", "source_channel": source_channel},
    )
    assert response.status_code == 201, response.text
    data = response.json()
    return data, {"Authorization": f"Bearer {data['session_token']}"}


def send_message(headers, session_id, text):
    response = client.post(
        f"/api/v1/agent/sessions/{session_id}/messages",
        json={"text": text},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()


def fill_profile(headers, session_id, values=None, start_done=0):
    last = None
    for index, text in enumerate(values or FULL_VALUES, start=1):
        last = send_message(headers, session_id, text)
        assert last["progress"]["done"] == start_done + index, (
            start_done + index,
            last["progress"],
        )
    return last


def test_full_candidate_flow():
    data, headers = create_consent()
    session_id = data["session_id"]
    assert data["progress"]["done"] == 0
    assert data["messages"][0]["role"] == "assistant"
    assert "政策问答" in data["messages"][0]["quick_replies"]

    first = send_message(headers, session_id, "小陈")
    assert first["progress"]["done"] == 1
    invalid = send_message(headers, session_id, "1998/13")
    assert invalid["progress"]["done"] == 1
    assert "YYYY-MM" in invalid["reply"]

    last = fill_profile(headers, session_id, FULL_VALUES[1:], start_done=1)
    assert last["progress"] == {
        "done": 7,
        "total": 7,
        "fields": [
            "name",
            "birth_ym",
            "area_text",
            "job_type",
            "has_ebike",
            "start_text",
            "experience_text",
        ],
    }
    assert "show_stations" in last["actions"]

    candidate = store.candidates[data["candidate_id"]]
    assert candidate["profile"]["has_ebike"] is True
    assert candidate["job_type"] == "fulltime"
    assert candidate["status"] == "complete"
    assert candidate["consent_version"] == "2025-11"

    policy = send_message(headers, session_id, "有哪些补贴政策？")
    assert policy["policy"]["source"]
    assert policy["policy"]["disclaimer"]
    assert policy["progress"]["done"] == 7
    assert "show_stations" in policy["actions"]

    stations_response = client.get(
        "/api/v1/stations", params={"area_text": "厦门市思明区"}
    )
    assert stations_response.status_code == 200
    stations = stations_response.json()["stations"]
    assert stations[0]["id"] == "st_siming"
    assert stations[0]["slots"]
    slot = stations[0]["slots"][0]

    booking_response = client.post(
        "/api/v1/bookings",
        json={"station_id": stations[0]["id"], "slot_start": slot},
        headers=headers,
    )
    assert booking_response.status_code == 201, booking_response.text
    booking = booking_response.json()
    assert booking["status"] == "booked"
    assert booking["station"]["id"] == "st_siming"
    booking_id = booking["id"]

    me = client.get("/api/v1/me", headers=headers).json()
    assert me["status"] == "booked"
    assert me["booking"]["id"] == booking_id

    stations_after = client.get(
        "/api/v1/stations", params={"area_text": "厦门市思明区"}
    ).json()["stations"]
    other_slot = stations_after[0]["slots"][0]
    assert other_slot != slot
    reschedule = client.post(
        f"/api/v1/bookings/{booking_id}/reschedule",
        json={"slot_start": other_slot},
        headers=headers,
    )
    assert reschedule.status_code == 200, reschedule.text
    assert reschedule.json()["slot_start"] == other_slot

    cancel = client.post(
        f"/api/v1/bookings/{booking_id}/cancel", headers=headers
    )
    assert cancel.status_code == 200
    assert cancel.json()["status"] == "cancelled"
    me = client.get("/api/v1/me", headers=headers).json()
    assert me["booking"] is None
    assert me["status"] == "complete"


def test_slot_conflict_and_closed_slot():
    data, headers = create_consent()
    session_id = data["session_id"]
    fill_profile(headers, session_id)
    station = client.get("/api/v1/stations").json()["stations"][0]
    slot = station["slots"][0]
    first = client.post(
        "/api/v1/bookings",
        json={"station_id": station["id"], "slot_start": slot},
        headers=headers,
    )
    assert first.status_code == 201

    data2, headers2 = create_consent()
    fill_profile(headers2, data2["session_id"])
    second = client.post(
        "/api/v1/bookings",
        json={"station_id": station["id"], "slot_start": slot},
        headers=headers2,
    )
    assert second.status_code == 409
    assert second.json()["code"] == "slot_unavailable"

    bad = client.post(
        "/api/v1/bookings",
        json={"station_id": station["id"], "slot_start": "not-a-slot"},
        headers=headers2,
    )
    assert bad.status_code == 400
    assert bad.json()["code"] == "invalid_slot"


def test_incomplete_profile_cannot_book():
    data, headers = create_consent()
    send_message(headers, data["session_id"], "小陈")
    station = client.get("/api/v1/stations").json()["stations"][0]
    response = client.post(
        "/api/v1/bookings",
        json={"station_id": station["id"], "slot_start": station["slots"][0]},
        headers=headers,
    )
    assert response.status_code == 409
    assert response.json()["code"] == "profile_incomplete"


def test_minor_cannot_continue():
    data, headers = create_consent()
    session_id = data["session_id"]
    send_message(headers, session_id, "小陈")
    response = send_message(headers, session_id, "2012-05")
    assert "end_minor" in response["actions"]
    assert store.candidates[data["candidate_id"]]["status"] == "rejected"
    follow_up = send_message(headers, session_id, "1998-06")
    assert "end_minor" in follow_up["actions"]


def test_handoff_event_and_endpoint():
    data, headers = create_consent()
    session_id = data["session_id"]
    response = send_message(headers, session_id, "我要转人工")
    assert "handoff" in response["actions"]
    assert response["state"]["stage"] == "handoff"
    assert any(e["type"] == "handoff.requested" for e in store.events)

    endpoint = client.post("/api/v1/handoff", json={}, headers=headers)
    assert endpoint.status_code == 200
    assert endpoint.json()["status"] == "handoff"


def test_agent_session_contract_without_consent():
    response = client.post("/api/v1/agent/sessions", json={})
    assert response.status_code == 201
    body = response.json()
    headers = {"Authorization": f"Bearer {body['session_token']}"}
    last = fill_profile(headers, body["session_id"])
    assert last["progress"]["done"] == 7
    assert last["state"]["messages"][-1]["role"] == "assistant"


def test_self_service_export_patch_withdraw():
    data, headers = create_consent()
    session_id = data["session_id"]
    fill_profile(headers, session_id)

    me = client.get("/api/v1/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["profile"]["name"] == "小陈"

    patched = client.patch(
        "/api/v1/me",
        json={"area_text": "厦门市湖里区", "has_ebike": False},
        headers=headers,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["profile"]["area_text"] == "厦门市湖里区"
    assert patched.json()["profile"]["has_ebike"] is False

    invalid = client.patch(
        "/api/v1/me", json={"birth_ym": "2012-01"}, headers=headers
    )
    assert invalid.status_code == 400
    assert invalid.json()["code"] == "minor_not_eligible"

    export = client.get("/api/v1/me/export", headers=headers)
    assert export.status_code == 200
    assert "attachment" in export.headers["content-disposition"]
    exported = json.loads(export.text)
    assert exported["candidate"]["profile"]["name"] == "小陈"

    withdrawn = client.post("/api/v1/me/withdraw", headers=headers)
    assert withdrawn.status_code == 200
    assert withdrawn.json()["success"] is True
    assert data["candidate_id"] not in store.candidates
    assert client.get("/api/v1/me", headers=headers).status_code == 401


def test_vault_permissions_and_reason():
    token = client.post(
        "/api/v1/vault/tokenize",
        json={"type": "phone", "value": "13800138000"},
    )
    assert token.status_code == 200

    no_key = client.post(
        "/api/v1/vault/detokenize",
        json={"token": token.json()["token"], "reason": "客服核验"},
    )
    assert no_key.status_code == 403

    wrong_key = client.post(
        "/api/v1/vault/detokenize",
        json={"token": token.json()["token"], "reason": "客服核验"},
        headers={"X-Staff-Key": "wrong"},
    )
    assert wrong_key.status_code == 403

    blank_reason = client.post(
        "/api/v1/vault/detokenize",
        json={"token": token.json()["token"], "reason": " "},
        headers={"X-Staff-Key": "dev-staff-key"},
    )
    assert blank_reason.status_code == 400
    assert blank_reason.json()["code"] == "reason_required"

    ok = client.post(
        "/api/v1/vault/detokenize",
        json={"token": token.json()["token"], "reason": "核验身份"},
        headers={"X-Staff-Key": "dev-staff-key"},
    )
    assert ok.status_code == 200
    assert ok.json()["value"] == "13800138000"
    assert any(e["type"] == "vault.detokenized" for e in store.events)


def test_webhook_events_signed():
    data, headers = create_consent()
    fill_profile(headers, data["session_id"])
    types = [event["type"] for event in store.events]
    assert "candidate.created" in types
    assert "candidate.updated" in types
    assert "candidate.completed" in types
    secret = "dev-secret-change-me"
    for event in store.events:
        raw = json.dumps(
            {
                "id": event["id"],
                "type": event["type"],
                "created_at": event["created_at"],
                "data": event["data"],
            },
            sort_keys=True,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
        expected = (
            "sha256="
            + hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()
        )
        assert event["signature"] == expected


def test_error_shapes():
    validation = client.post("/api/v1/consents", json={})
    assert validation.status_code == 422
    assert validation.json()["code"] == "validation_error"
    assert "message" in validation.json()

    unauthorized = client.get("/api/v1/me")
    assert unauthorized.status_code == 401
    assert unauthorized.json()["code"] == "unauthorized"


def test_openapi_contract_is_published():
    response = client.get("/openapi.json")
    assert response.status_code == 200, response.text
    schema = response.json()
    paths = schema["paths"]
    required = {
        ("post", "/api/v1/consents"),
        ("post", "/api/v1/agent/sessions"),
        ("get", "/api/v1/agent/sessions/{session_id}"),
        ("post", "/api/v1/agent/sessions/{session_id}/messages"),
        ("post", "/api/v1/handoff"),
        ("get", "/api/v1/stations"),
        ("post", "/api/v1/bookings"),
        ("get", "/api/v1/bookings/{booking_id}"),
        ("post", "/api/v1/bookings/{booking_id}/reschedule"),
        ("post", "/api/v1/bookings/{booking_id}/cancel"),
        ("get", "/api/v1/me"),
        ("patch", "/api/v1/me"),
        ("get", "/api/v1/me/export"),
        ("post", "/api/v1/me/withdraw"),
        ("post", "/api/v1/vault/tokenize"),
        ("post", "/api/v1/vault/detokenize"),
    }
    for method, path in required:
        assert path in paths, path
        assert method in paths[path], (method, path)
    assert schema["info"]["version"] == "1.0.0"
    assert client.get("/docs").status_code == 200
