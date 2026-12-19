"""Independent review regression for task 20261218-01.

The stale-answer guard in api/main.py relies on the client sending
``expected_field``.  A stale page (or a browser still running the pre-fix
bundle) omits that field, so its old answer is parsed as the *new* current
field.  The free-text area field accepts the previous birth-date answer and
the wrong value is stored.

"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from api.main import app
from api.store import store

client = TestClient(app)


@pytest.fixture(autouse=True)
def clean_store(monkeypatch):
    monkeypatch.setattr("api.main.STAFF_KEY", "test-staff")
    monkeypatch.setenv("WEBHOOK_SECRET", "test-secret")
    store.reset()
    yield
    store.reset()


def test_stale_answer_without_expected_field_does_not_write_next_field():
    consent = client.post(
        "/api/v1/consents",
        json={"consent_version": "2025-11", "source_channel": "qr_siming"},
    ).json()
    headers = {"Authorization": "Bearer " + consent["session_token"]}
    url = "/api/v1/agent/sessions/" + consent["session_id"] + "/messages"

    first = client.post(url, headers=headers, json={"text": "小陈", "expected_field": "name"})
    assert first.status_code == 200, first.text
    second = client.post(url, headers=headers, json={"text": "1990-01", "expected_field": "birth_ym"})
    assert second.status_code == 200, second.text
    assert second.json()["state"]["current_field"] == "area_text"

    # Page B is still showing the birth-date prompt and is an old bundle:
    # it does not include expected_field.  Its stale answer must not be
    # accepted as the area answer.
    stale = client.post(url, headers=headers, json={"text": "1998-06"})

    me = client.get("/api/v1/me", headers=headers).json()
    assert stale.status_code == 409, (
        f"stale answer accepted (HTTP {stale.status_code}); profile={me['profile']}"
    )
    assert "area_text" not in me["profile"], (
        f"birth answer was written as area_text: {me['profile']}"
    )
    assert me["profile"]["birth_ym"] == "1990-01"
